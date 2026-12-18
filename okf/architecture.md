---
type: System Architecture
title: OneFlow System Architecture
description: High-level architecture of the OneFlow ERP system including technology stack, component layout, and key design decisions.
tags: [architecture, stack, overview]
timestamp: 2026-12-18
---

# System Architecture

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | TanStack Start (TanStack Router + TanStack Query), React 19, Vite 8, TypeScript, Tailwind CSS v4, shadcn-style Base UI components, recharts |
| Backend | FastAPI (Python), SQLModel ORM, SQLite / PostgreSQL, Alembic |
| Auth | argon2-cffi (password hashing) + PyJWT (access/refresh tokens), HttpOnly refresh cookie |
| PWA | `vite-plugin-pwa` manifest + custom Workbox service worker build (`scripts/build-sw.mjs`), offline caching, installable |
| Build | npm (`tanstack-frontend`), Node 22 for frontend; Python 3.11+ for backend |

## Component Layout

```
Browser ──→ TanStack Start server (node server.mjs, port 3000) ──→ FastAPI (port 8000)
                  │                                                     │
                  ├─ PWA Service Worker + /health                       ├─ SQLite (dev) / PostgreSQL (prod)
                  ├─ /api/* streaming proxy (size/timeout limits)       └─ Alembic Migrations (head 0022)
                  └─ HTTPS proxy (port 443/4443) for LAN PWA
```

## Key Decisions

- **Single-tenant**: one deployment per customer
- **Access token** in `sessionStorage`; **Refresh token** as HttpOnly cookie; single-flight refresh in `src/lib/api.ts`
- SQLite for dev (at `backend/app/db/oneflow.db`, gitignored), PostgreSQL for prod; demo data via `backend/seed.py`
- Optional auto-seed admin (`AUTO_SEED_ADMIN`, default false); demo credentials `admin` / `admin123`
- Frontend proxies `/api/*` to `BACKEND_URL` at runtime (Vite proxy in dev, `server.mjs` in prod) — no build-time env needed
- HTTPS proxy (`tanstack-frontend/https-proxy.js`, port 443/4443) for PWA support on local networks
- The original Next.js frontend was retired in favor of `tanstack-frontend/` (kept only in git history)
- Legacy `/api/v1/purchase-requests` & `/api/v1/marketing-requests` shims remain behind `LEGACY_REQUEST_SHIMS_ENABLED` (default true) and are deprecated
- Backend rate limiting is in-process (single-replica target); startup migrations auto-apply one revision at a time

## Domains

- [Auth System](/auth/auth-system.md)
- [Inventory System](/inventory/inventory-system.md)
- [Production System](/production/production-system.md)
- [Procurement System](/procurement/procurement-system.md)
- [Request System](/requests/request-system.md)
- [Logistics System](/logistics/logistics-system.md)

## See Also

- [API Endpoints](/endpoints/api-endpoints.md)
- [Frontend Architecture](/frontend/frontend-architecture.md)
- [Deployment](/operations/deployment.md)
