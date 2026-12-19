# Event Schema

Shared event schema definitions for the protocol. This crate provides canonical, versioned event types and serialization helpers so that contracts, indexers, and off-chain services agree on the exact wire format of emitted events.

## Purpose

- Define a single source of truth for event payloads emitted across the protocol.
- Provide stable, versioned event identifiers and topic/name constants.
- Offer serialization/deserialization helpers that guarantee deterministic encoding.
- Allow contracts to validate event payloads before emitting them.

## Public Entrypoints and Types

| Item | Kind | Description |
| --- | --- | --- |
| `EventSchema` | struct | Container describing a named, versioned event schema with its field definitions. |
| `EventField` | struct | Describes a single field: name, type tag, and whether it is indexed. |
| `EventType` | enum | Discriminator for supported event kinds (e.g. transfer, mint, burn, approval, config change). |
| `SchemaVersion` | struct | Semantic version wrapper used to tag event schemas. |
| `register_schema` | fn | Registers/validates an `EventSchema` and returns its canonical identifier. |
| `get_schema` | fn | Looks up a registered schema by `EventType` and `SchemaVersion`. |
| `encode_event` | fn | Serializes an event payload against a registered schema into canonical bytes. |
| `decode_event` | fn | Deserializes canonical bytes back into a typed event payload. |
| `validate_event` | fn | Checks a payload against its schema (field presence, types, ordering). |
| `event_topic` | fn | Returns the canonical topic/name string for an event type and version. |

> Exact signatures and additional helper types are defined in `src/lib.rs`; this table summarizes the public surface.

## Storage Keys

This crate is a pure library and defines **no persistent storage**. It does not read or write contract storage. Any contract that uses these schemas is responsible for its own storage layout.

## Event Definitions

The crate defines the canonical shape of the following event categories (see `EventType`):

| Event | Key fields | Notes |
| --- | --- | --- |
| Transfer | `from`, `to`, `amount` | `from`/`to` indexed. |
| Mint | `to`, `amount` | `to` indexed. |
| Burn | `from`, `amount` | `from` indexed. |
| Approval | `owner`, `spender`, `amount` | `owner`/`spender` indexed. |
| ConfigChange | `key`, `old_value`, `new_value` | Admin-only emission expected. |

Each event carries a `SchemaVersion` so consumers can handle format evolution. Canonical encoding is deterministic: fields are serialized in schema-declared order.

## Errors

| Error | Meaning |
| --- | --- |
| `SchemaNotFound` | No schema registered for the requested `EventType`/`SchemaVersion`. |
| `SchemaAlreadyRegistered` | Attempt to register a duplicate schema identifier. |
| `InvalidSchema` | Schema definition is malformed (duplicate field names, empty fields, etc.). |
| `VersionMismatch` | Payload version does not match the schema used to decode it. |
| `ValidationFailed` | Payload failed field/type validation against its schema. |
| `DecodeError` | Canonical bytes could not be decoded into a payload. |

## Security Notes

- **Determinism:** Encoding must be deterministic across platforms; do not rely on map iteration order. Fields are ordered by the schema.
- **Versioning:** Never mutate an existing schema in place. Add a new `SchemaVersion` and keep old versions decodable to avoid breaking indexers.
- **Validation before emit:** Contracts should call `validate_event` before emitting to prevent malformed events reaching off-chain consumers.
- **No trust in decoded input:** `decode_event` output must be treated as untrusted until validated; do not assume field ranges or invariants.
- **Topic collisions:** `event_topic` includes the version to prevent cross-version topic collisions; consumers must match on both name and version.
- **No secrets:** Event payloads are public on-chain data; never include sensitive material in any schema field.