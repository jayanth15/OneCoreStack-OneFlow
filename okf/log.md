# Change Log

**Initialization** — 2026-06-27

Created OKF bundle from existing codebase inventory:
- [/architecture.md](/architecture.md)
- [/auth/auth-system.md](/auth/auth-system.md)
- [/inventory/inventory-system.md](/inventory/inventory-system.md)
- [/production/production-system.md](/production/production-system.md)
- [/procurement/procurement-system.md](/procurement/procurement-system.md)
- [/requests/request-system.md](/requests/request-system.md)
- [/logistics/logistics-system.md](/logistics/logistics-system.md)
- [/endpoints/api-endpoints.md](/endpoints/api-endpoints.md)
- [/frontend/frontend-architecture.md](/frontend/frontend-architecture.md)
- [/operations/deployment.md](/operations/deployment.md)

**Refresh** — 2026-12-18

- Retired the Next.js `frontend/` app; `tanstack-frontend/` is the single UI. Updated `/architecture.md`, `/frontend/frontend-architecture.md`, `/operations/deployment.md`, `/index.md`.
- Documented `LEGACY_REQUEST_SHIMS_ENABLED` deprecation flag in `/requests/request-system.md` and `/endpoints/api-endpoints.md`.
- Noted Alembic head `0021` (one-time inventory repair), gitignored DB/graph snapshots, live-update hooks, query-key contract, and production server `/health`/proxy hardening.

**Dispatch & Spares update** — 2026-12-18

- Migration `0022`: dispatch `bill_no` + `transport` columns; `transport_option` table seeded from the handwritten transport list with manual-add API (`GET/POST /api/v1/dispatch/transport-options`).
- Dispatch cancel (status `cancelled` and `DELETE`) restricted to admins in backend and UI.
- Spares stock-adjustment/add-variant flows preserve active search filters and refresh `searchVariantsMap` so quantities update immediately while searching.
