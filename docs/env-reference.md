# `@lumen/server` environment variables

The server validates these settings at startup using
[`envSchema`](../packages/server/src/env.ts). Required means the application
needs the value for the described feature; secrets are not required when that
feature is not enabled. Defaults are applied by the application where noted.

| Name | Type | Default | Required | Description | Example |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | string | `development` | No | Runtime environment; `production` enables production logging and error handling. | `NODE_ENV=production` |
| `PORT` | integer | `3000` | No | HTTP port for the server. | `PORT=8080` |
| `STELLAR_NETWORK` | string | `testnet` | No | Stellar network (commonly `testnet`, `mainnet`, or `local`). | `STELLAR_NETWORK=mainnet` |
| `HORIZON_URL` | URL | — | No | Horizon REST API endpoint. | `HORIZON_URL=https://horizon-testnet.stellar.org` |
| `SOROBAN_RPC_URL` | URL | — | No | Soroban RPC endpoint. | `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org` |
| `API_KEY` | string | — | No | API key configured by the server entry point. | `API_KEY=<secret>` |
| `LUMEN_API_KEY` | string | — | No | API key used by authentication middleware when no key is supplied in code. | `LUMEN_API_KEY=<secret>` |
| `JWT_SECRET` | string | — | No | Secret used to verify RBAC JWTs. | `JWT_SECRET=<secret>` |
| `LUMEN_JWT_SECRET` | string | — | No | Secret used to verify JWTs in API-key authentication middleware. | `LUMEN_JWT_SECRET=<secret>` |
| `RATE_LIMIT_WINDOW_MS` | number | — | No | Rate-limit window duration in milliseconds. | `RATE_LIMIT_WINDOW_MS=60000` |
| `RATE_LIMIT_MAX` | integer | — | No | Maximum requests allowed in a rate-limit window. | `RATE_LIMIT_MAX=100` |
| `SHUTDOWN_GRACE_PERIOD_MS` | number | — | No | Grace period for in-flight work during shutdown. | `SHUTDOWN_GRACE_PERIOD_MS=30000` |
| `LOG_LEVEL` | enum | `debug` (non-production), `info` (production) | No | Pino log level. | `LOG_LEVEL=info` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | URL | `http://localhost:4318` | No | OpenTelemetry OTLP HTTP collector endpoint. | `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318` |
| `OTEL_EXPORTER_OTLP_HEADERS` | string | — | No | Comma-separated `key=value` headers for the OTLP exporter. | `OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer%20token` |
| `OTEL_SERVICE_NAME` | string | `lumen-server` | No | OpenTelemetry service name. | `OTEL_SERVICE_NAME=payments-api` |
| `OTEL_SERVICE_VERSION` | string | package version, then `0.0.0` | No | OpenTelemetry service version. | `OTEL_SERVICE_VERSION=1.2.0` |
| `OTEL_DEPLOYMENT_ENVIRONMENT` | string | `NODE_ENV`, then `development` | No | Deployment environment reported in traces. | `OTEL_DEPLOYMENT_ENVIRONMENT=production` |
| `OTEL_LOG_LEVEL` | string | — | No | Enables OpenTelemetry diagnostic logging. | `OTEL_LOG_LEVEL=DEBUG` |
| `SIGNER_PROVIDER` | string | `env` | No | Signing backend (`env` or `awskms`). Unknown values warn and fall back to `env`. | `SIGNER_PROVIDER=awskms` |
| `COSIGNER_SECRET` | string | — | Yes, for `env` signer | Stellar secret key for the co-signer. | `COSIGNER_SECRET=<secret>` |
| `FEE_PAYER_SECRET` | string | — | Yes, for `env` signer | Stellar secret key for the fee payer. | `FEE_PAYER_SECRET=<secret>` |
| `KMS_COSIGNER_KEY_ID` | string | — | Yes, for AWS KMS | AWS KMS key ID for the co-signer. | `KMS_COSIGNER_KEY_ID=alias/lumen-cosigner` |
| `KMS_FEE_PAYER_KEY_ID` | string | — | Yes, for AWS KMS | AWS KMS key ID for the fee payer. | `KMS_FEE_PAYER_KEY_ID=alias/lumen-fee-payer` |
| `KMS_REGION` | string | `AWS_REGION` | Yes, for AWS KMS | AWS region for KMS; falls back to `AWS_REGION`. | `KMS_REGION=us-east-1` |
| `AWS_REGION` | string | — | No | AWS SDK region fallback for KMS. | `AWS_REGION=us-east-1` |
| `AZURE_KEY_VAULT_URL` | URL | — | No | Azure Key Vault URL for Azure-backed signing. | `AZURE_KEY_VAULT_URL=https://vault.vault.azure.net` |
| `AZURE_KEY_NAME` | string | — | No | Azure Key Vault key name. | `AZURE_KEY_NAME=lumen-signer` |
| `AZURE_WRAPPED_KEY` | string | — | No | Wrapped signing key for Azure-backed signing. | `AZURE_WRAPPED_KEY=<wrapped-key>` |
| `AZURE_KEY_VERSION` | string | — | No | Optional Azure Key Vault key version. | `AZURE_KEY_VERSION=current` |
| `GOOGLE_OAUTH_ACCESS_TOKEN` | string | — | No | OAuth access token for GCP KMS signing. | `GOOGLE_OAUTH_ACCESS_TOKEN=<token>` |
| `DATABASE_URL` | string | — | No | Prisma database connection string. | `DATABASE_URL=postgresql://user:pass@localhost/lumen` |
| `PRISMA_LOG_QUERIES` | string | `false` | No | Set to `true` to enable Prisma query logging. | `PRISMA_LOG_QUERIES=true` |
| `SPONSOR_MIN_BALANCE` | number | — | No | Minimum sponsor balance used by the fee-sponsor monitor. | `SPONSOR_MIN_BALANCE=10` |
| `SPONSOR_POLL_INTERVAL_MS` | number | — | No | Fee-sponsor monitor polling interval in milliseconds. | `SPONSOR_POLL_INTERVAL_MS=30000` |
| `SPONSOR_ALERT_WEBHOOK_URL` | URL | — | No | Webhook notified by the fee-sponsor monitor. | `SPONSOR_ALERT_WEBHOOK_URL=https://hooks.example.com/alerts` |
| `LUMEN_WEBHOOK_DELIVERY_LOG_PATH` | string | — | No | Optional path for webhook delivery logs. | `LUMEN_WEBHOOK_DELIVERY_LOG_PATH=/var/log/lumen/webhooks.log` |

Never commit real secret values. Configure them through your deployment
platform's secret manager.
