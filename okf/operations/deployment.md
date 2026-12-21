---
type: Deployment
title: Deployment and Operations
description: Setup scripts, runtime configuration, database migrations/backups, Docker deployment, and scaling notes for OneFlow.
tags: [deployment, operations, setup, configuration, backup, docker]
timestamp: 2026-12-18
---

# Deployment and Operations

## Startup Scripts (LAN / PWA setup)

| Script | Platform | Purpose |
|---|---|---|
| `start-linux.sh` | Linux | Generate/refresh local CA + server cert, `npm run build` TanStack frontend, start backend (8000), frontend (`node server.mjs`, 3000, `BACKEND_URL=http://127.0.0.1:8000`), HTTPS proxy (iptables 443 → 4443) |
| `stop-linux.sh` | Linux | Stop backend/frontend/proxy and remove iptables rules |
| `start.bat` | Windows | Install/refresh NSSM services (`OneFlow-Backend`, `OneFlow-Frontend` → `node server.mjs`, `OneFlow-HTTPS`) and start them |
| `stop.bat` | Windows | Stop/remove the three services |
| `install.bat` | Windows | venv + pip, `npm ci`, frontend build, firewall rules, cert generation (OpenSSL or PowerShell fallback), NSSM download |
| `tanstack-frontend/https-proxy.js` | Both | HTTPS reverse proxy (443 Windows / 4443 Linux behind iptables) in front of port 3000 |
| `tanstack-frontend/Dockerfile` | Containers | Multi-stage Node 22 build; runs `node server.mjs` with `HEALTHCHECK` on `/health` |

Node **22** is required for the frontend. Python 3.11+ for the backend.

## Environment Configuration

### Backend (`backend/.env`)

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | JWT signing secret (default placeholder refused when `ENVIRONMENT != development`) |
| `DATABASE_URL` | PostgreSQL connection string (absolute SQLite path `backend/app/db/oneflow.db` used by default) |
| `CORS_ORIGINS` | Allowed frontend origins (default `["*"]`; wildcard warning in non-dev) |
| `MODULE_PLANNING` / `MODULE_ROUTING` / `MODULE_RESOURCES` / `MODULE_OUTSOURCING` / `MODULE_QUALITY` / `MODULE_DISPATCH` | Optional module flags (default false) |
| `UNIFIED_REQUESTS_ENABLED` | Unified request feature flag (default true) |
| `LEGACY_REQUEST_SHIMS_ENABLED` | Include deprecated `/api/v1/purchase-requests` and `/api/v1/marketing-requests` shims (default true; set false once clients use `/api/v1/requests`) |
| `AUTO_SEED_ADMIN` | Auto-seed `admin` / `admin123` on an empty DB (default false; production should stay false) |

### Frontend runtime (`tanstack-frontend`)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | `server.mjs` listen port |
| `BACKEND_URL` | `http://localhost:8000` | Upstream FastAPI URL for dev proxy and production `/api` proxy |
| `MAX_REQUEST_BYTES` | `52428800` (50 MiB) | Max forwarded request body; larger gets `413` |
| `PROXY_TIMEOUT_MS` | `60000` | Upstream connect/headers/idle timeout; returns `504` |

No frontend `.env.local` is needed. `/health` returns `{"status":"ok","app":"OneFlow"}`.

## Database & Migrations

- **Dev**: SQLite at `backend/app/db/oneflow.db` (gitignored; never committed — use Alembic + `backend/seed.py` for demo data).
- **Prod**: PostgreSQL via `DATABASE_URL`.
- **Startup**: `init_db()` then Alembic. Fresh DBs without `alembic_version` run legacy catch-up migrations, stamp `0009`, then upgrade to head. Managed DBs only apply pending revisions, one checkpoint per revision. Current head: **`0023`**.
- **Inventory repair**: runs once per database via migration `0021` (`repair_inventory_on_connection`), not on every boot.
- **Dispatch fields & transport options** (migration `0022`): `dispatch.bill_no`, `dispatch.transport`, and `transport_option` table seeded with defaults + manual additions via API.
- **Dispatch customer name** (migration `0023`): nullable `dispatch.customer_name` for manual customer details on dispatch create/edit. Existing databases upgrade automatically on backend startup.
- **Legacy catch-up**: `backend/app/core/legacy_migrations.py` is frozen compatibility code for pre-Alembic databases; new schema changes go in `backend/alembic/versions/`.
- **Backups**: automated daily at 17:30 to `backend/app/db/backups/YYYY/MM/DD/oneflow.db` (90-day retention), scheduler in `backend/app/core/backup.py`; admin UI also offers download backup.

## Scaling & Production Notes

- The app targets a **single backend process/replica**. Startup auto-migrations can race across replicas — run `alembic upgrade head` as an explicit release step if scaling out.
- The login/refresh rate limiter (`backend/app/core/rate_limit.py`) is **in-process memory**; multi-worker/replica deployments need a shared store (e.g. Redis).
- Run the frontend with `node server.mjs` (or the Docker image) behind HTTPS; bind TLS via your ingress/load balancer or the included `https-proxy.js` for LAN setups.
- Set real `SECRET_KEY`, restrict `CORS_ORIGINS`, and keep `AUTO_SEED_ADMIN=false` in production.

## Logging

Logs written to `logs/` directory by the LAN scripts:
- `backend.log` / `backend-error.log`
- `frontend.log` / `frontend-error.log`
- `https-proxy.log` / `https-proxy-error.log`

Container deployments log to stdout/stderr (captured by the platform).

## Related

- [Architecture](/architecture.md)
- [Frontend Architecture](/frontend/frontend-architecture.md)
- Setup guide: `SETUP.md` in project root
