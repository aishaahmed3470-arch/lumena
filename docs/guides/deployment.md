# Production Deployment Guide

This guide walks through running the server in production: reference topology, Docker Compose, Redis, secrets, health probes, Prometheus scraping, upgrades/rollbacks, and common failure modes.

> **Key management:** This guide covers *running* the server. For generating, storing, rotating, and backing up signing keys, see [`docs/production-key-management.md`](../production-key-management.md). Read that document before deploying to production.

---

## Table of Contents

1. [Reference Topology](#reference-topology)
2. [Prerequisites](#prerequisites)
3. [Configuration Checklist](#configuration-checklist)
4. [Docker Compose Deployment](#docker-compose-deployment)
5. [Redis: Sequences and Rate Limiting](#redis-sequences-and-rate-limiting)
6. [Reverse Proxy and TLS](#reverse-proxy-and-tls)
7. [Health Probes](#health-probes)
8. [Prometheus Scraping](#prometheus-scraping)
9. [Upgrade and Rollback](#upgrade-and-rollback)
10. [Failure Modes](#failure-modes)
11. [Clean-Machine Verification](#clean-machine-verification)

---

## Reference Topology

```
                        ┌──────────────────────────┐
   Internet ── TLS ────▶│  Reverse proxy (nginx /  │
                        │  Caddy / ALB)            │
                        └────────────┬─────────────┘
                                     │ HTTP (internal)
                 ┌───────────────────┼───────────────────┐
                 ▼                   ▼                   ▼
        ┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
        │  server #1      │ │  server #2      │ │  server #N      │
        │  (stateless)    │ │  (stateless)    │ │  (stateless)    │
        └────────┬────────┘ └────────┬────────┘ └────────┬────────┘
                 │                   │                   │
      ┌──────────┼───────────────────┼───────────────────┼──────────┐
      ▼          ▼                   ▼                   ▼          ▼
┌──────────┐ ┌──────────┐     ┌──────────────┐   ┌──────────────────────┐
│  Redis   │ │ Postgres │     │  Prometheus  │   │ Stellar / Soroban RPC│
│ sequences│ │  (state) │     │  (scrapes    │   │  (Horizon / RPC)     │
│ + rate   │ │          │     │   /metrics)  │   │                      │
│  limits  │ │          │     └──────────────┘   └──────────────────────┘
└──────────┘ └──────────┘
```

**Design notes**

- **Server instances are stateless.** All shared state lives in Redis (sequence allocation, rate-limit counters) and Postgres. You can scale horizontally behind the proxy by adding instances.
- **Redis is required for multi-instance deployments.** Sequence numbers must be allocated atomically across instances; rate limits must be shared. See [Redis](#redis-sequences-and-rate-limiting).
- **Postgres** holds durable application state. Use a managed instance or a replicated setup; do not run a single container in production.
- **Prometheus** scrapes each server instance's `/metrics` endpoint directly (not through the proxy) so it can reach instances individually.
- **Stellar/Soroban** endpoints are external dependencies; the server talks to Horizon and/or Soroban RPC as configured.

---

## Prerequisites

- Docker Engine 24+ and Docker Compose v2 (`docker compose version`).
- A host (or orchestrator) with outbound HTTPS access to your Stellar/Soroban endpoints.
- A TLS-terminating reverse proxy in front of the server.
- A Postgres database (managed or self-hosted) and a Redis instance (managed or self-hosted).
- Secrets manager or equivalent for injecting environment variables (see [Configuration Checklist](#configuration-checklist)).

---

## Configuration Checklist

All server configuration is via environment variables. The canonical list lives in `.env.example` (repo root) and `docker/.env.example` (Compose defaults). Copy one to `.env` and fill in every value marked **required**.

### Required

| Variable | Purpose | Notes |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode | Set to `production`. |
| `PORT` | HTTP listen port | Default `3000`; must match proxy upstream and health probe. |
| `DATABASE_URL` | Postgres connection string | Use TLS (`?sslmode=require`) for remote databases. |
| `REDIS_URL` | Redis connection string | Required for multi-instance; see [Redis](#redis-sequences-and-rate-limiting). |
| `STELLAR_NETWORK` | `testnet` or `mainnet` | Must match the keys and endpoints you configure. |
| `STELLAR_HORIZON_URL` | Horizon endpoint | e.g. `https://horizon.stellar.org`. |
| `SOROBAN_RPC_URL` | Soroban RPC endpoint | e.g. `https://soroban-rpc.stellar.org`. |
| `SIGNING_KEY_SECRET` (or your secret-manager reference) | Signing key material | **Never commit.** See [`docs/production-key-management.md`](../production-key-management.md). |
| `API_AUTH_SECRET` | Auth token signing/verification | Generate with `openssl rand -hex 32`. |

### Recommended

| Variable | Purpose | Notes |
| --- | --- | --- |
| `LOG_LEVEL` | Log verbosity | `info` in production; `debug` only for troubleshooting. |
| `METRICS_ENABLED` | Expose `/metrics` | `true` when Prometheus scrapes the instance. |
| `RATE_LIMIT_ENABLED` | Enable rate limiting | `true` in production; backed by Redis. |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | Rate-limit tuning | Match your SLA. |
| `HEALTH_DETAILED` | Verbose health output | Keep `false` on public-facing probes; `true` for internal diagnostics. |
| `CORS_ORIGINS` | Allowed browser origins | Comma-separated; do not use `*` in production. |
| `SHUTDOWN_TIMEOUT_MS` | Graceful shutdown window | Default `10000`; must be less than proxy/orchestrator kill timeout. |

### Secret handling rules

- **Never** bake secrets into images or commit `.env` files. Inject via your orchestrator's secret store or a mounted file.
- Restrict `.env` file permissions (`chmod 600`) if used on-host.
- Rotate `API_AUTH_SECRET` and signing keys per [`docs/production-key-management.md`](../production-key-management.md).
- Verify no secret is echoed in logs at startup (the server redacts known secret variables; double-check with `LOG_LEVEL=debug` in staging).

---

## Docker Compose Deployment

The repository ships a reference Compose file at `docker/docker-compose.yml` and default env values at `docker/.env.example`.

### 1. Prepare the environment

```bash
cp docker/.env.example docker/.env
# Edit docker/.env and fill in every required variable from the checklist above.
chmod 600 docker/.env
```

### 2. Start the stack

```bash
docker compose -f docker/docker-compose.yml --env-file docker/.env up -d
```

This starts the server (and, in the reference file, Redis/Postgres/Prometheus for local or single-host use). For production, point `DATABASE_URL` and `REDIS_URL` at managed services and remove the bundled data containers via an override file.

### 3. Production override example

Create `docker/docker-compose.prod.yml` to override the reference file for production:

```yaml
services:
  server:
    image: your-registry/your-server:${IMAGE_TAG:?set IMAGE_TAG}
    restart: unless-stopped
    environment:
      NODE_ENV: production
      METRICS_ENABLED: "true"
      RATE_LIMIT_ENABLED: "true"
      HEALTH_DETAILED: "false"
    # Secrets are injected by the orchestrator / secret store, not from a file.
    deploy:
      replicas: 2
      resources:
        limits:
          cpus: "1.0"
          memory: 512M
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:${PORT:-3000}/health/live"]
      interval: 15s
      timeout: 3s
      retries: 3
      start_period: 20s

  # Disable bundled data services in production; use managed Postgres/Redis.
  postgres:
    deploy:
      replicas: 0
  redis:
    deploy:
      replicas: 0
```

Run with both files:

```bash
docker compose \
  -f docker/docker-compose.yml \
  -f docker/docker-compose.prod.yml \
  --env-file docker/.env \
  up -d
```

> **Note:** `deploy.replicas` is honored by Swarm and some Compose setups; with plain `docker compose` on a single host, run multiple named services or use an orchestrator (Kubernetes, ECS, Nomad) for horizontal scaling. The server itself is stateless, so any orchestrator works.

### 4. Verify

```bash
docker compose -f docker/docker-compose.yml ps
curl -fsS http://localhost:${PORT:-3000}/health/live
```

---

## Redis: Sequences and Rate Limiting

Redis is a **hard requirement** for any deployment with more than one server instance. The server uses it (see `packages/server/src/redis.ts`) for:

- **Sequence allocation** — Stellar account sequence numbers must be allocated atomically so concurrent requests from different instances never reuse a sequence. Redis provides the atomic increment/lock primitives the server relies on.
- **Rate limiting** — Counters are shared across instances so limits apply globally, not per-instance.

### Requirements

- **Persistence:** Enable AOF (`appendonly yes`) or RDB snapshots so sequence state survives restarts. Losing sequence state can cause transaction submission failures until resynchronized.
- **Availability:** Use a managed Redis with replication/failover, or Redis Sentinel. A single un-replicated Redis is a single point of failure.
- **Security:** Require auth (`requirepass` / ACLs), enable TLS (`rediss://`), and restrict network access to the server instances.
- **Memory:** Set `maxmemory` and an eviction policy of `noeviction` (or `volatile-*` only if you are certain rate-limit keys carry TTLs). Evicting sequence keys is unsafe.

### Connection string

```
REDIS_URL=rediss://:PASSWORD@redis-host:6380/0
```

### Single-instance caveat

A single server instance can run without Redis for rate limiting, but **sequence allocation still benefits from Redis** and the server expects `REDIS_URL` in production mode. Do not rely on in-process state for sequences in any deployment that may scale or restart.

### Verifying Redis connectivity

```bash
redis-cli -u "$REDIS_URL" PING   # expect PONG
```

The server logs a clear error at startup if `REDIS_URL` is unreachable when required.

---

## Reverse Proxy and TLS

Terminate TLS at the proxy and forward plain HTTP to the server instances.

### nginx example

```nginx
upstream app_backend {
    server 127.0.0.1:3001;
    server 127.0.0.1:3002;
    keepalive 32;
}

server {
    listen 443 ssl http2;
    server_name api.example.com;

    ssl_certificate     /etc/ssl/certs/api.example.com.crt;
    ssl_certificate_key /etc/ssl/private/api.example.com.key;

    # Do not expose metrics or detailed health publicly.
    location /metrics { deny all; }
    location /health/detailed { deny all; }

    location / {
        proxy_pass http://app_backend;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
```

### Proxy checklist

- Forward `X-Forwarded-For` and `X-Forwarded-Proto` so the server logs and rate limits see real client IPs.
- Set `proxy_read_timeout` above your slowest expected request but below client timeouts.
- Block `/metrics` and detailed health endpoints from the public internet; scrape them internally.
- Ensure the proxy's upstream health checks use `/health/live` (see below).

---

## Health Probes

Health endpoints are implemented in `packages/server/src/health/diagnostics.ts`.

| Endpoint | Purpose | Use for |
| --- | --- | --- |
| `GET /health/live` | Liveness: process is up and able to serve. Does **not** check dependencies. | Container/orchestrator liveness probe, proxy upstream check. |
| `GET /health/ready` | Readiness: dependencies (Postgres, Redis, Stellar/Soroban reachability) are healthy. | Load-balancer readiness, rolling-update gating. |
| `GET /health/detailed` | Full diagnostics with per-dependency status. | Internal troubleshooting only; **do not expose publicly**. |

### Probe configuration guidance

- **Liveness:** `GET /health/live`, interval 15s, timeout 3s, failure threshold 3. Restart the container after repeated failures.
- **Readiness:** `GET /health/ready`, interval 10s, timeout 5s, failure threshold 3. Remove the instance from the load balancer on failure without restarting it.
- **Startup:** allow a `start_period` (20–30s) for the server to connect to dependencies before liveness failures count.
- Keep `HEALTH_DETAILED=false` on public-facing instances so `/health/ready` returns a minimal status without leaking dependency details.

---

## Prometheus Scraping

Metrics are exposed by `packages/server/src/metrics.ts` at `GET /metrics` when `METRICS_ENABLED=true`. The reference scrape config is at `docker/prometheus/prometheus.yml`.

### Scrape configuration

Each server instance must be scraped individually so per-instance metrics are preserved:

```yaml
scrape_configs:
  - job_name: "server"
    metrics_path: /metrics
    scrape_interval: 15s
    static_configs:
      - targets:
          - "server-1.internal:3000"
          - "server-2.internal:3000"
```

In dynamic environments, use service discovery (Kubernetes `kubernetes_sd_configs`, Consul, or DNS SRV) instead of static targets.

### Checklist

- Set `METRICS_ENABLED=true` on every instance.
- Scrape over the internal network only; never expose `/metrics` through the public proxy.
- Alert on: readiness failures, elevated error-rate counters, rate-limit rejections, Redis/Postgres connection errors, and sequence-allocation failures.
- Keep scrape interval (15s) shorter than your alert `for:` windows.

---

## Upgrade and Rollback

The server is stateless, so upgrades are rolling replacements of instances. Sequence and rate-limit state live in Redis; durable state lives in Postgres.

### Upgrade procedure

1. **Pin an image tag.** Build and push `your-registry/your-server:<version>`; never deploy `:latest` to production.
2. **Review migrations.** If the release includes Postgres migrations, run them **before** rolling out new instances, and confirm they are backward-compatible with the previous version (expand/contract pattern).
3. **Roll out one instance at a time:**
   - Start the new instance alongside the old.
   - Wait for `GET /health/ready` to return healthy.
   - Add it to the proxy/load balancer, then drain and remove one old instance.
   - Repeat until all instances run the new version.
4. **Verify:** check `/health/ready`, error-rate and latency metrics, and a smoke-test request against a read endpoint.
5. **Record the previous image tag** for rollback.

```bash
# Example: update IMAGE_TAG and re-apply
IMAGE_TAG=v1.4.0 docker compose \
  -f docker/docker-compose.yml \
  -f docker/docker-compose.prod.yml \
  --env-file docker/.env \
  up -d --no-deps --scale server=2 server
```

### Rollback procedure

1. **Redeploy the previous image tag** using the same rolling process (`IMAGE_TAG=<previous>`).
2. **Database migrations:** only roll back schema changes if the release shipped a reversible down-migration **and** no new-version instance wrote incompatible data. Prefer forward-fixes over down-migrations in production.
3. **Verify** `/health/ready` and metrics return to baseline.
4. **Investigate** before re-attempting the upgrade.

### Zero-downtime requirements

- At least two instances behind the proxy during upgrades.
- Readiness gating so traffic only reaches healthy instances.
- Graceful shutdown (`SHUTDOWN_TIMEOUT_MS`) shorter than the orchestrator's kill timeout so in-flight requests drain.

---

## Failure Modes

| Failure | Symptom | Impact | Mitigation / Recovery |
| --- | --- | --- | --- |
| **Redis unreachable** | `/health/ready` fails; logs show Redis connection errors; sequence allocation and rate limiting fail | New transactions cannot be safely sequenced; rate limits unenforced or requests rejected | Restore Redis (failover/replica promotion). Server reconnects automatically. Ensure AOF/RDB persistence so sequence state is not lost. |
| **Redis data loss (no persistence)** | Sequence-allocation errors after restart; duplicate/nonce errors from Stellar | Transaction submission failures until sequences resync | Enable AOF/RDB; use replicated Redis. Resync account sequences from Horizon. |
| **Postgres unreachable** | `/health/ready` fails; request errors | Requests depending on durable state fail | Failover to standby / restore managed DB. Instances recover when connectivity returns. |
| **Stellar Horizon / Soroban RPC degraded** | `/health/ready` reports dependency unhealthy; elevated upstream errors | Transaction submission and chain reads fail or slow | Fail over to alternate RPC/Horizon endpoint; check provider status. Consider circuit-breaking at the proxy. |
| **Instance crash / OOM** | Liveness probe fails; container restarts | Brief capacity loss | Orchestrator restarts instance; other instances absorb traffic. Raise memory limits if recurring. |
| **Bad config / missing secret** | Server fails at startup; crash loop | Instance never becomes ready | Fix env/secret and redeploy. Startup validation logs the missing variable name (never the value). |
| **Proxy misconfiguration** | 502/504 from proxy; upstream unreachable | All traffic fails | Verify upstream targets and `PORT` match; check proxy health checks use `/health/live`. |
| **Rate-limit misconfiguration** | Legitimate traffic rejected (429) or limits ineffective | Availability or abuse exposure | Tune `RATE_LIMIT_WINDOW_MS`/`RATE_LIMIT_MAX`; confirm Redis counters are shared across instances. |
| **Metrics scrape failing** | Prometheus target down; gaps in dashboards | Reduced observability | Confirm `METRICS_ENABLED=true`, network reachability, and correct target list. |
| **Disk full (logs/data)** | Write errors; container instability | Service degradation | Configure log rotation; monitor disk usage; alert at 80%. |
| **Clock skew** | Auth token validation failures; rate-limit window anomalies | Auth/limit errors | Run NTP on all hosts; keep skew under a few seconds. |

---

## Clean-Machine Verification

Use this checklist to validate the guide on a fresh host before relying on it:

1. Install Docker Engine and Compose v2.
2. `git clone` the repository and `cd` into it.
3. `cp docker/.env.example docker/.env`, fill in required variables (use testnet endpoints and a throwaway key for the smoke test).
4. `docker compose -f docker/docker-compose.yml --env-file docker/.env up -d`.
5. Confirm `GET /health/live` and `GET /health/ready` return healthy.
6. Confirm `GET /metrics` returns Prometheus-format output (with `METRICS_ENABLED=true`).
7. Confirm Redis is reachable (`redis-cli -u "$REDIS_URL" PING` → `PONG`).
8. Send a smoke-test request through the proxy and confirm a 2xx response.
9. Perform a rolling upgrade to a new image tag and confirm no failed requests during the rollout.
10. Roll back to the previous tag and confirm recovery.

---

## Related Documentation

- [`docs/production-key-management.md`](../production-key-management.md) — signing key generation, storage, rotation, and backup.
- `.env.example` — full environment variable reference.
- `docker/.env.example` — Compose default environment values.
- `docker/docker-compose.yml` — reference stack.
- `docker/prometheus/prometheus.yml` — reference scrape configuration.
- `packages/server/src/redis.ts` — Redis usage for sequences and rate limiting.
- `packages/server/src/health/diagnostics.ts` — health probe implementation.
- `packages/server/src/metrics.ts` — Prometheus metrics.