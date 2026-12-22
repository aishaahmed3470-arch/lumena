import type {
  Policy,
  SpendLimit,
  VelocityRule,
  AllowlistRule,
  BlocklistRule,
  AssetAllowlistRule,
  TimeBoundsRule,
  MaxOperationsRule,
} from "@lumen/types";

/**
 * Optional activation/expiry window for a policy (#645).
 *
 * Semantics:
 * - `activation` (inclusive) and `expiry` (exclusive) are ISO-8601 timestamps.
 * - When neither is set the policy is always active (backwards-compatible default).
 * - When `expiry` is set it must be strictly after `activation` (or after now if
 *   `activation` is omitted).
 * - A policy outside its window is treated as inactive and denies all transactions
 *   with `POLICY_NOT_ACTIVE` / `POLICY_EXPIRED`.
 */
export interface PolicyWindowOptions {
  activation?: string | Date;
  expiry?: string | Date;
}

export interface PolicyFactoryOptions {
  window?: PolicyWindowOptions;
}

export interface AssetAllowlistOptions {
  /** Stellar issuer addresses (G... or C...) permitted for the listed asset codes (#647). */
  issuers?: string[];
  /** Stellar issuer addresses explicitly denied, taking precedence over `issuers`. */
  deniedIssuers?: string[];
}

export interface MemoRequirementOptions {
  /** When true, a destination memo is required on payments (#652). */
  required?: boolean;
  /** Optional memo type restriction, e.g. "text" | "id" | "hash" | "return". */
  type?: "text" | "id" | "hash" | "return";
  /** Optional maximum memo length in bytes. */
  maxLength?: number;
}

export interface PolicyOverride {
  /** Rule type being overridden. */
  type: Policy["rules"][number]["type"];
  /** Replacement rule, or `null` to remove the inherited rule. */
  rule: Policy["rules"][number] | null;
}

/**
 * Creates a child policy that inherits rules from `parent` (#646).
 *
 * Precedence: explicit `overrides` always win over inherited rules. An override
 * with `rule: null` removes the inherited rule of that type. Rules of types not
 * mentioned in `overrides` are inherited verbatim. The child's window defaults
 * to the parent's window unless explicitly provided.
 */
export function createChildPolicy(
  parent: Policy,
  overrides: PolicyOverride[] = [],
  options: PolicyFactoryOptions = {},
): Policy {
  const overrideMap = new Map<PolicyOverride["type"], Policy["rules"][number] | null>();
  for (const override of overrides) {
    overrideMap.set(override.type, override.rule);
  }
  const inherited = parent.rules.filter((rule) => !overrideMap.has(rule.type));
  const applied = overrides
    .map((override) => override.rule)
    .filter((rule): rule is Policy["rules"][number] => rule !== null);
  const rules: Policy["rules"] = [...inherited, ...applied];
  if (rules.length === 0) {
    throw new PolicySchemaValidationError(["child policy must contain at least one rule"]);
  }
  const window = options.window ?? {
    activation: parent.activation,
    expiry: parent.expiry,
  };
  const child: Policy = {
    id: crypto.randomUUID(),
    walletId: parent.walletId,
    rules,
    createdAt: new Date(),
    parentId: parent.id,
    overrides: overrides.map((override) => ({
      type: override.type,
      rule: override.rule,
    })),
    ...(window.activation !== undefined ? { activation: window.activation } : {}),
    ...(window.expiry !== undefined ? { expiry: window.expiry } : {}),
  };
  return validatePolicy(child);
}

function applyWindow(policy: Policy, options?: PolicyFactoryOptions): Policy {
  if (!options?.window) return policy;
  const { activation, expiry } = options.window;
  return {
    ...policy,
    ...(activation !== undefined ? { activation } : {}),
    ...(expiry !== undefined ? { expiry } : {}),
  };
}

export function createSpendLimitPolicy(
  walletId: string,
  asset: string,
  maxPerTx: string,
  maxDaily: string,
  options?: PolicyFactoryOptions,
): Policy {
  const rule: SpendLimit = { type: "spend_limit", asset, maxPerTx, maxDaily };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

export function createVelocityPolicy(
  walletId: string,
  maxTransactions: number,
  windowMinutes: number,
  options?: PolicyFactoryOptions,
): Policy {
  const rule: VelocityRule = { type: "velocity", maxTransactions, windowMinutes };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

export function createAllowlistPolicy(
  walletId: string,
  destinations: string[],
  options?: PolicyFactoryOptions,
): Policy {
  const rule: AllowlistRule = { type: "allowlist", destinations };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

export function createBlocklistPolicy(
  walletId: string,
  destinations: string[],
  options?: PolicyFactoryOptions,
): Policy {
  const rule: BlocklistRule = { type: "blocklist", destinations };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

export function createAssetAllowlistPolicy(
  walletId: string,
  assets: string[],
  options?: PolicyFactoryOptions & AssetAllowlistOptions,
): Policy {
  const rule: AssetAllowlistRule = {
    type: "asset_allowlist",
    assets,
    ...(options?.issuers !== undefined ? { issuers: options.issuers } : {}),
    ...(options?.deniedIssuers !== undefined ? { deniedIssuers: options.deniedIssuers } : {}),
  };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

export function createTimeBoundsPolicy(
  walletId: string,
  maxWindowSeconds?: number,
  allowUnbounded?: boolean,
  options?: PolicyFactoryOptions,
): Policy {
  const rule: TimeBoundsRule = { type: "timebounds", maxWindowSeconds, allowUnbounded };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

export function createMaxOperationsPolicy(
  walletId: string,
  maxOperations: number,
  options?: PolicyFactoryOptions,
): Policy {
  const rule: MaxOperationsRule = { type: "max_operations", maxOperations };
  return applyWindow(
    { id: crypto.randomUUID(), walletId, rules: [rule], createdAt: new Date() },
    options,
  );
}

/**
 * Creates a payment policy that requires a destination memo (#652).
 *
 * When `required` is true, payments without a memo are denied with
 * `DESTINATION_MEMO_REQUIRED`. `type` and `maxLength` further constrain the
 * memo when present.
 */
export function createMemoRequirementPolicy(
  walletId: string,
  options: MemoRequirementOptions = {},
  factoryOptions?: PolicyFactoryOptions,
): Policy {
  const rule = {
    type: "memo_requirement" as const,
    required: options.required ?? true,
    ...(options.type !== undefined ? { memoType: options.type } : {}),
    ...(options.maxLength !== undefined ? { maxLength: options.maxLength } : {}),
  };
  return applyWindow(
    {
      id: crypto.randomUUID(),
      walletId,
      rules: [rule as unknown as Policy["rules"][number]],
      createdAt: new Date(),
    },
    factoryOptions,
  );
}

export type PolicyTemplateName = "conservative" | "payroll" | "dapp-session";

export function createConservativeTemplatePolicy(walletId: string): Policy {
  const rules: Policy["rules"] = [
    { type: "spend_limit", asset: "XLM", maxPerTx: "100", maxDaily: "500" },
    { type: "velocity", maxTransactions: 5, windowMinutes: 60 },
    { type: "allowlist", destinations: [] },
  ];
  return { id: crypto.randomUUID(), walletId, rules, createdAt: new Date() };
}

export function createPayrollTemplatePolicy(walletId: string): Policy {
  const rules: Policy["rules"] = [
    { type: "spend_limit", asset: "XLM", maxPerTx: "1000", maxDaily: "10000" },
    { type: "timebounds", maxWindowSeconds: 3600, allowUnbounded: false },
  ];
  return { id: crypto.randomUUID(), walletId, rules, createdAt: new Date() };
}

export function createDappSessionTemplatePolicy(walletId: string): Policy {
  const rules: Policy["rules"] = [
    { type: "session_key", maxDurationSeconds: 3600 },
    { type: "contract_allowlist", contracts: [] },
    { type: "max_operations", maxOperations: 10 },
  ];
  return { id: crypto.randomUUID(), walletId, rules, createdAt: new Date() };
}

export const POLICY_TEMPLATES: Record<PolicyTemplateName, (walletId: string) => Policy> = {
  conservative: createConservativeTemplatePolicy,
  payroll: createPayrollTemplatePolicy,
  "dapp-session": createDappSessionTemplatePolicy,
};

export function createPolicyFromTemplate(walletId: string, templateName: PolicyTemplateName): Policy {
  const factory = POLICY_TEMPLATES[templateName];
  if (!factory) {
    throw new Error(`Unknown policy template: ${templateName}`);
  }
  return factory(walletId);
}

/**
 * Stable, machine-readable reason codes emitted by policy evaluation and
 * surfaced to SDK consumers. These values are part of the public contract and
 * must not be renamed or repurposed.
 */
export const POLICY_REASON_CODES = {
  ALLOWED: "POLICY_ALLOWED",
  SPEND_LIMIT_PER_TX_EXCEEDED: "SPEND_LIMIT_PER_TX_EXCEEDED",
  SPEND_LIMIT_DAILY_EXCEEDED: "SPEND_LIMIT_DAILY_EXCEEDED",
  VELOCITY_LIMIT_EXCEEDED: "VELOCITY_LIMIT_EXCEEDED",
  DESTINATION_NOT_ALLOWLISTED: "DESTINATION_NOT_ALLOWLISTED",
  DESTINATION_BLOCKLISTED: "DESTINATION_BLOCKLISTED",
  ASSET_NOT_ALLOWLISTED: "ASSET_NOT_ALLOWLISTED",
  TIME_BOUNDS_EXCEEDED: "TIME_BOUNDS_EXCEEDED",
  MAX_OPERATIONS_EXCEEDED: "MAX_OPERATIONS_EXCEEDED",
  SESSION_KEY_EXPIRED: "SESSION_KEY_EXPIRED",
  CONTRACT_NOT_ALLOWLISTED: "CONTRACT_NOT_ALLOWLISTED",
  INVALID_POLICY: "INVALID_POLICY",
  POLICY_NOT_ACTIVE: "POLICY_NOT_ACTIVE",
  POLICY_EXPIRED: "POLICY_EXPIRED",
  ASSET_ISSUER_NOT_ALLOWLISTED: "ASSET_ISSUER_NOT_ALLOWLISTED",
  ASSET_ISSUER_DENIED: "ASSET_ISSUER_DENIED",
  DESTINATION_MEMO_REQUIRED: "DESTINATION_MEMO_REQUIRED",
  DESTINATION_MEMO_INVALID: "DESTINATION_MEMO_INVALID",
} as const;

export type PolicyReasonCode = (typeof POLICY_REASON_CODES)[keyof typeof POLICY_REASON_CODES];

/** Maps each rule type to the reason code emitted when that rule denies a transaction. */
export const RULE_DENIAL_REASON_CODES: Record<Policy["rules"][number]["type"], PolicyReasonCode> = {
  spend_limit: POLICY_REASON_CODES.SPEND_LIMIT_PER_TX_EXCEEDED,
  velocity: POLICY_REASON_CODES.VELOCITY_LIMIT_EXCEEDED,
  allowlist: POLICY_REASON_CODES.DESTINATION_NOT_ALLOWLISTED,
  blocklist: POLICY_REASON_CODES.DESTINATION_BLOCKLISTED,
  asset_allowlist: POLICY_REASON_CODES.ASSET_NOT_ALLOWLISTED,
  timebounds: POLICY_REASON_CODES.TIME_BOUNDS_EXCEEDED,
  max_operations: POLICY_REASON_CODES.MAX_OPERATIONS_EXCEEDED,
  session_key: POLICY_REASON_CODES.SESSION_KEY_EXPIRED,
  contract_allowlist: POLICY_REASON_CODES.CONTRACT_NOT_ALLOWLISTED,
  memo_requirement: POLICY_REASON_CODES.DESTINATION_MEMO_REQUIRED,
};

export const POLICY_EXPORT_SCHEMA_VERSION = 1 as const;

export interface PolicyExportDocument {
  schemaVersion: typeof POLICY_EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  policy: Policy;
}

export class PolicySchemaValidationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid policy document: ${issues.join("; ")}`);
    this.name = "PolicySchemaValidationError";
    this.issues = issues;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/** Stellar issuer addresses are 56-char StrKey values starting with G (account) or C (contract). */
const STELLAR_ISSUER_PATTERN = /^[GC][A-Z2-7]{55}$/;

function isStellarIssuer(value: unknown): value is string {
  return typeof value === "string" && STELLAR_ISSUER_PATTERN.test(value);
}

const MEMO_TYPES = new Set(["text", "id", "hash", "return"]);

function validateRule(rule: unknown, index: number, issues: string[]): void {
  const path = `rules[${index}]`;
  if (!isRecord(rule)) {
    issues.push(`${path} must be an object`);
    return;
  }
  const type = rule.type;
  if (!isNonEmptyString(type)) {
    issues.push(`${path}.type must be a non-empty string`);
    return;
  }
  if (!(type in RULE_DENIAL_REASON_CODES)) {
    issues.push(`${path}.type "${type}" is not a supported rule type`);
    return;
  }
  switch (type) {
    case "spend_limit":
      if (!isNonEmptyString(rule.asset)) issues.push(`${path}.asset must be a non-empty string`);
      if (!isNonEmptyString(rule.maxPerTx)) issues.push(`${path}.maxPerTx must be a non-empty string`);
      if (!isNonEmptyString(rule.maxDaily)) issues.push(`${path}.maxDaily must be a non-empty string`);
      break;
    case "velocity":
      if (!isFiniteNumber(rule.maxTransactions) || rule.maxTransactions < 0) {
        issues.push(`${path}.maxTransactions must be a non-negative number`);
      }
      if (!isFiniteNumber(rule.windowMinutes) || rule.windowMinutes <= 0) {
        issues.push(`${path}.windowMinutes must be a positive number`);
      }
      break;
    case "allowlist":
    case "blocklist":
      if (!isStringArray(rule.destinations)) issues.push(`${path}.destinations must be a string array`);
      break;
    case "asset_allowlist":
      if (!isStringArray(rule.assets)) issues.push(`${path}.assets must be a string array`);
      if (rule.issuers !== undefined) {
        if (!isStringArray(rule.issuers)) {
          issues.push(`${path}.issuers must be a string array`);
        } else if (!rule.issuers.every(isStellarIssuer)) {
          issues.push(`${path}.issuers must contain valid Stellar issuer addresses`);
        }
      }
      if (rule.deniedIssuers !== undefined) {
        if (!isStringArray(rule.deniedIssuers)) {
          issues.push(`${path}.deniedIssuers must be a string array`);
        } else if (!rule.deniedIssuers.every(isStellarIssuer)) {
          issues.push(`${path}.deniedIssuers must contain valid Stellar issuer addresses`);
        }
      }
      break;
    case "memo_requirement":
      if (rule.required !== undefined && typeof rule.required !== "boolean") {
        issues.push(`${path}.required must be a boolean`);
      }
      if (rule.memoType !== undefined && !(typeof rule.memoType === "string" && MEMO_TYPES.has(rule.memoType))) {
        issues.push(`${path}.memoType must be one of text, id, hash, return`);
      }
      if (rule.maxLength !== undefined && (!isFiniteNumber(rule.maxLength) || rule.maxLength <= 0)) {
        issues.push(`${path}.maxLength must be a positive number`);
      }
      break;
    case "timebounds":
      if (rule.maxWindowSeconds !== undefined && (!isFiniteNumber(rule.maxWindowSeconds) || rule.maxWindowSeconds < 0)) {
        issues.push(`${path}.maxWindowSeconds must be a non-negative number`);
      }
      if (rule.allowUnbounded !== undefined && typeof rule.allowUnbounded !== "boolean") {
        issues.push(`${path}.allowUnbounded must be a boolean`);
      }
      break;
    case "max_operations":
      if (!isFiniteNumber(rule.maxOperations) || rule.maxOperations < 0) {
        issues.push(`${path}.maxOperations must be a non-negative number`);
      }
      break;
    case "session_key":
      if (!isFiniteNumber(rule.maxDurationSeconds) || rule.maxDurationSeconds <= 0) {
        issues.push(`${path}.maxDurationSeconds must be a positive number`);
      }
      break;
    case "contract_allowlist":
      if (!isStringArray(rule.contracts)) issues.push(`${path}.contracts must be a string array`);
      break;
  }
}

export function validatePolicy(policy: unknown): Policy {
  const issues: string[] = [];
  if (!isRecord(policy)) {
    throw new PolicySchemaValidationError(["policy must be an object"]);
  }
  if (!isNonEmptyString(policy.id)) issues.push("id must be a non-empty string");
  if (!isNonEmptyString(policy.walletId)) issues.push("walletId must be a non-empty string");
  if (!Array.isArray(policy.rules) || policy.rules.length === 0) {
    issues.push("rules must be a non-empty array");
  } else {
    policy.rules.forEach((rule, index) => validateRule(rule, index, issues));
  }
  const createdAt = policy.createdAt;
  if (!(createdAt instanceof Date) && !(typeof createdAt === "string" && !Number.isNaN(Date.parse(createdAt)))) {
    issues.push("createdAt must be a valid Date or ISO-8601 string");
  }
  const activation = policy.activation;
  const expiry = policy.expiry;
  if (activation !== undefined && !(activation instanceof Date) && !isIsoTimestamp(activation)) {
    issues.push("activation must be a valid Date or ISO-8601 string");
  }
  if (expiry !== undefined && !(expiry instanceof Date) && !isIsoTimestamp(expiry)) {
    issues.push("expiry must be a valid Date or ISO-8601 string");
  }
  if (activation !== undefined && expiry !== undefined) {
    const activationMs = activation instanceof Date ? activation.getTime() : Date.parse(activation as string);
    const expiryMs = expiry instanceof Date ? expiry.getTime() : Date.parse(expiry as string);
    if (!Number.isNaN(activationMs) && !Number.isNaN(expiryMs) && expiryMs <= activationMs) {
      issues.push("expiry must be after activation");
    }
  }
  if (policy.parentId !== undefined && !isNonEmptyString(policy.parentId)) {
    issues.push("parentId must be a non-empty string");
  }
  if (policy.overrides !== undefined) {
    if (!Array.isArray(policy.overrides)) {
      issues.push("overrides must be an array");
    } else {
      policy.overrides.forEach((override, index) => {
        const overridePath = `overrides[${index}]`;
        if (!isRecord(override)) {
          issues.push(`${overridePath} must be an object`);
          return;
        }
        if (!isNonEmptyString(override.type) || !(override.type in RULE_DENIAL_REASON_CODES)) {
          issues.push(`${overridePath}.type must be a supported rule type`);
        }
        if (override.rule !== null && override.rule !== undefined) {
          validateRule(override.rule, index, issues);
        }
      });
    }
  }
  if (issues.length > 0) {
    throw new PolicySchemaValidationError(issues);
  }
  const normalized: Policy = {
    ...(policy as unknown as Policy),
    createdAt: createdAt instanceof Date ? createdAt : new Date(createdAt as string),
    ...(activation instanceof Date ? { activation: activation.toISOString() } : {}),
    ...(expiry instanceof Date ? { expiry: expiry.toISOString() } : {}),
  };
  return normalized;
}

export function exportPolicy(policy: Policy): PolicyExportDocument {
  const validated = validatePolicy(policy);
  return {
    schemaVersion: POLICY_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    policy: validated,
  };
}

export function serializePolicy(policy: Policy): string {
  return JSON.stringify(exportPolicy(policy), null, 2);
}

export function importPolicy(input: string | PolicyExportDocument): Policy {
  let document: unknown;
  if (typeof input === "string") {
    try {
      document = JSON.parse(input);
    } catch (error) {
      throw new PolicySchemaValidationError([
        `document is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ]);
    }
  } else {
    document = input;
  }
  if (!isRecord(document)) {
    throw new PolicySchemaValidationError(["document must be an object"]);
  }
  if (document.schemaVersion !== POLICY_EXPORT_SCHEMA_VERSION) {
    throw new PolicySchemaValidationError([
      `schemaVersion must be ${POLICY_EXPORT_SCHEMA_VERSION}`,
    ]);
  }
  if (!("policy" in document)) {
    throw new PolicySchemaValidationError(["policy is required"]);
  }
  return validatePolicy(document.policy);
}
