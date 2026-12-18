---
type: Frontend Architecture
title: Frontend Architecture and Pages (TanStack Start)
description: TanStack Start frontend with TanStack Router/Query, shadcn-style Base UI components, PWA support, role-aware navigation, and a hardened Node API proxy.
tags: [frontend, tanstack, react, vite, shadcn, pwa, pages, components, query]
timestamp: 2026-12-18
---

# Frontend Architecture

`tanstack-frontend/` is the canonical OneFlow UI. The previous Next.js `frontend/` app was retired and removed from the working tree in December 2026 (it remains in git history — see `docs/legacy-next-frontend.md`).

## Tech Stack

- **TanStack Start** + **TanStack Router** (file-based routes) + **TanStack Query v5**
- React 19, Vite 8, TypeScript, Zod (`validateSearch` for URL state)
- Tailwind CSS v4, shadcn-style components on `@base-ui/react`, Hugeicons + Lucide
- recharts for dashboard charts
- PWA: `vite-plugin-pwa` manifest + custom `scripts/build-sw.mjs` (Workbox `generateSW`) generating `dist/client/sw.js`; registered by `PwaRegister` via `virtual:pwa-register`; `/api/*` is `NetworkOnly`
- Node **22** required (`engines: >=22 <23`)

## Runtime & API Proxy

- **Dev** (`npm run dev`): Vite on `:3000`, `/api` proxy → `BACKEND_URL` (default `http://localhost:8000`).
- **Prod** (`npm run build` then `npm start` → `node server.mjs`):
  1. `GET /health` → JSON health payload (Docker `HEALTHCHECK`).
  2. `/api/*` → buffered request body with `MAX_REQUEST_BYTES` limit (default 50 MiB, `413` if exceeded), forwarded to `BACKEND_URL` with `x-forwarded-for/proto/host`; upstream responses stream back preserving `Content-Length`/`Set-Cookie`; idle/connect timeout `PROXY_TIMEOUT_MS` (default 60s; `504` timeout, `502` unreachable).
  3. Static files from `dist/client` (`Cache-Control: immutable` for hashed assets; `no-cache` for HTML, `sw.js`, manifests); path traversal blocked.
  4. Everything else → TanStack Start SSR fetch handler.
- Runtime env: `PORT` (default 3000), `BACKEND_URL`, `MAX_REQUEST_BYTES`, `PROXY_TIMEOUT_MS`. No build-time env file is needed.
- `Dockerfile` is a multi-stage `node:22-bookworm-slim` image with `HEALTHCHECK`.
- Root `start-linux.sh` / `start.bat` / `install.bat` build and run this app; `tanstack-frontend/https-proxy.js` provides the optional LAN HTTPS proxy (port 443 → 3000) for PWA installs.

## Auth Flow

1. `src/lib/auth.ts` stores the access token in `sessionStorage` (`oneflow_access_token`); refresh token is an HttpOnly cookie.
2. `_auth.tsx` guards routes (`beforeLoad` redirect + `AuthGuard` for SSR hydration).
3. `src/lib/api.ts` (`apiFetch`) attaches the Bearer header and, on `401`, runs a **single-flight** `/api/v1/auth/refresh` (backend rotates refresh tokens), retries once, else clears session and redirects to `/login`.
4. `src/lib/user.ts` stores a user snapshot in `sessionStorage` (`oneflow_user`) and exposes permission helpers (`canAccessInventory`, `canEditInventory`, `canRequestFromDept`, `canRequestInventory`, role checks).

## Data Layer

- **Query-key convention**: full request URL as `queryKey[0]` (`["/api/v1/requests?limit=20"]`), optional `RequestInit` as second entry. `defaultQueryFn` calls `apiFetchJson`.
- Defaults: `staleTime: 30s`, `gcTime: 5m`, `retry: 1`, `refetchOnWindowFocus: false`.
- `createQueryClient()` overrides `invalidateQueries` to match URL keys by resource prefix with path/query boundaries and bust `/api/v1/dashboard` when inventory roots are invalidated. Tested in `src/lib/query-client.test.ts`.
- Client-side fetching only (`useQuery`/`useMutation`); no route loaders. List pages keep filters/page/search in URL via Zod `validateSearch`.
- Layout live counters live in `src/hooks/use-live-updates.ts`: shared inbox/unread queries poll every 30s with `refetchIntervalInBackground: false` and dedupe across components; `useLiveQueryRefresh()` in `_auth.tsx` refreshes on `notifications-updated`, focus, and visibility changes.

## Navigation

**Desktop (md+):**
- Fixed left sidebar — permission-gated: Dashboard, Inventory, Schedule, Production, Requests, Receipts; GRN / Dispatch / Gate Passes / Purchase Orders require `*_access` flags or admin; Admin section: Vendors, Suppliers, Departments, Users, BOM, History, Settings.
- Fixed TopBar overlay: notification bell (list/read/read-all, retry/empty/error states, 30s polling, deep-links to `/dashboard/requests?highlight=`), user menu (profile, dept, inventory access, sign out).

**Mobile (<md):**
- Bottom tab bar: Home, Inventory, Schedule, Production + "More" drawer with Requests/Receipts, permission-gated pages, admin links, profile, PWA install/help, sign out.

## Pages

| Route | Description |
|---|---|
| `/login` | Login form |
| `/setup` | Device setup (CA certificate for PWA) |
| `/dashboard` | KPI dashboard, charts, awaiting approval, deliveries |
| `/dashboard/requests` | Unified requests list/form/detail dialog (tabs, inbox, URL validated search/highlight) |
| `/dashboard/receipts` | Receipts list and sign-off/dispute |
| `/dashboard/purchase-requests` | Legacy purchase-request shim view |
| `/dashboard/purchase-orders` | Purchase orders |
| `/dashboard/grn` | Goods Received Notes |
| `/dashboard/dispatch` | Dispatch (extracted form + inventory combobox in `components/dispatch/`) |
| `/dashboard/gate-passes` | Gate passes (extracted form + combobox in `components/gate-passes/`) |
| `/dashboard/vendors` | Vendors list + `$name` detail |
| `/dashboard/suppliers` | Suppliers list + `$id` detail |
| `/dashboard/schedule` | Schedule list/create/edit |
| `/dashboard/production` | Production overview, planning, processing (orders/job cards), time report; job card create/edit routes (`processing/$id/jobs/new`, `processing/$id/jobs/$jobId/edit`) |
| `/dashboard/inventory` | Inventory overview + raw-materials, finished-goods, semi-finished, consumables, attachments, weeders, spares (list/detail/new + variant/service routes), scraps, stock-alerts, cycle-count |
| `/dashboard/history` | Unified audit log |
| `/dashboard/admin/*` | users, departments, bom, settings |
| `/pwa-debug` | PWA diagnostics |

## Shared Components & Helpers

- Layout: `auth-guard.tsx`, `desktop-sidebar.tsx`, `bottom-nav.tsx`, `top-bar.tsx`, `page-header.tsx`, `pwa-register.tsx`.
- Feature: `components/requests/*` (type tabs, request form, customer-dispatch block, detail dialog), `components/inventory/inventory-type-page.tsx` + `item-form.tsx`, `components/production/job-card` routes, `components/dispatch/dispatch-form.tsx`, `components/gate-passes/gate-pass-form.tsx`.
- UI/UX: `components/ui/*` (Base UI wrappers, `AppToaster`), `lib/toast.ts` (`notifyError`), `lib/print-report.ts` (paginated fetch + printable reports with company header), `lib/requests.ts`, `lib/receipts.ts`.
- Hooks: `use-live-updates.ts`, `use-debounced-search.ts`, `use-pwa-install.ts`.

## Testing

- `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` run in CI (`.github/workflows/ci.yml`).
- Vitest suites: `lib/query-client.test.ts`, `lib/user.test.ts`, `lib/api.test.ts`, `lib/requests.test.ts`, `hooks/use-debounced-search.test.tsx`, `server.test.mjs` (production proxy/static/SSR tests).

## PWA

- Manifest (standalone, `/dashboard` start, `#2563EB`), icons, `NetworkOnly` for API calls, generated `sw.js`.
- HTTPS proxy + local CA flow; `/setup` explains certificate install and Android 7+ caveats.
- Note: `public/manifest.json` is a leftover template file; the runtime manifest is generated by `vite-plugin-pwa` from `vite.config.ts`.

## Related

- [Architecture](/architecture.md)
- [API Endpoints](/endpoints/api-endpoints.md)
- [Deployment](/operations/deployment.md)
