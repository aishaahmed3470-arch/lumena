import {
  POLICY_REASON_CODES as SHARED_POLICY_REASON_CODES,
  POLICY_REASON_CODE_DESCRIPTIONS as SHARED_POLICY_REASON_CODE_DESCRIPTIONS,
  type PolicyReasonCode as SharedPolicyReasonCode,
} from "@lumen/types";

/**
 * Stable, documented reason codes returned alongside policy denial messages.
 *
 * Every policy rule that can deny a transaction returns exactly one of these
 * codes so that clients (web SDK, CLI, dashboards) can branch on a stable
 * identifier instead of parsing human-readable messages.
 *
 * The canonical list lives in `@lumen/types` so that server, SDK and CLI
 * consumers share a single source of truth. This module re-exports it for
 * backwards compatibility with existing server-side imports.
 *
 * Reason codes added for newer policy features:
 *
 * - Activation / expiry windows (#645):
 *   - `POLICY_NOT_YET_ACTIVE` — the policy's `activationTime` is in the future.
 *   - `POLICY_EXPIRED` — the policy's `expiryTime` has passed.
 * - Policy inheritance (#646):
 *   - `POLICY_INHERITANCE_CYCLE` — the inheritance chain forms a cycle.
 *   - `POLICY_PARENT_NOT_FOUND` — a referenced parent policy does not exist.
 * - Asset issuer allowlists (#647):
 *   - `ASSET_ISSUER_NOT_ALLOWLISTED` — the asset issuer is not in the allowlist.
 *   - `ASSET_ISSUER_DENIED` — the asset issuer is explicitly denied.
 * - Destination memo requirements (#652):
 *   - `DESTINATION_MEMO_MISSING` — a required destination memo was not supplied.
 *   - `DESTINATION_MEMO_INVALID` — the destination memo failed validation.
 */
export const POLICY_REASON_CODES = SHARED_POLICY_REASON_CODES;

export type PolicyReasonCode = SharedPolicyReasonCode;

/** Human-readable description for each reason code, used in the OpenAPI docs. */
export const POLICY_REASON_CODE_DESCRIPTIONS: Record<PolicyReasonCode, string> =
  SHARED_POLICY_REASON_CODE_DESCRIPTIONS;

/**
 * Maps policy rule types to the reason code returned when the rule denies a
 * transaction. Rule types that cannot deny (or that return a dynamic reason
 * code) are intentionally omitted.
 *
 * New rule types introduced alongside the reason codes above:
 *
 * - `activationWindow` / `expiryWindow` (#645) → `POLICY_NOT_YET_ACTIVE`,
 *   `POLICY_EXPIRED`
 * - `inheritance` (#646) → `POLICY_INHERITANCE_CYCLE`,
 *   `POLICY_PARENT_NOT_FOUND`
 * - `assetIssuerAllowlist` (#647) → `ASSET_ISSUER_NOT_ALLOWLISTED`,
 *   `ASSET_ISSUER_DENIED`
 * - `destinationMemo` (#652) → `DESTINATION_MEMO_MISSING`,
 *   `DESTINATION_MEMO_INVALID`
 */
export const RULE_DENIAL_REASON_CODES: Readonly<
  Record<string, readonly PolicyReasonCode[]>
> = {
  // Existing rule types (unchanged for backwards compatibility).
  assetCode: ["ASSET_CODE_NOT_ALLOWED"],
  assetCodeAllowlist: ["ASSET_CODE_NOT_ALLOWED"],
  assetCodeDenylist: ["ASSET_CODE_DENIED"],
  amountLimit: ["AMOUNT_LIMIT_EXCEEDED"],
  destinationAllowlist: ["DESTINATION_NOT_ALLOWED"],
  destinationDenylist: ["DESTINATION_DENIED"],
  timeWindow: ["OUTSIDE_TIME_WINDOW"],
  velocityLimit: ["VELOCITY_LIMIT_EXCEEDED"],
  requiredSigners: ["INSUFFICIENT_SIGNERS"],
  memoRequired: ["MEMO_MISSING"],

  // #645 — policy activation and expiry windows.
  activationWindow: ["POLICY_NOT_YET_ACTIVE"],
  expiryWindow: ["POLICY_EXPIRED"],

  // #646 — policy inheritance with explicit override precedence.
  inheritance: ["POLICY_INHERITANCE_CYCLE", "POLICY_PARENT_NOT_FOUND"],

  // #647 — asset issuer allowlists alongside asset-code restrictions.
  assetIssuerAllowlist: ["ASSET_ISSUER_NOT_ALLOWLISTED"],
  assetIssuerDenylist: ["ASSET_ISSUER_DENIED"],

  // #652 — destination memo requirements.
  destinationMemo: ["DESTINATION_MEMO_MISSING", "DESTINATION_MEMO_INVALID"],
};