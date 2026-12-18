# Legacy Next.js Frontend (Retired)

The original Next.js 16 `frontend/` app has been retired. `tanstack-frontend/` is now the single UI.

- It was removed from the working tree on **2026-12-18**; the complete source is still available in git history prior to that commit (for example `git show <commit>:frontend/app/dashboard/...`).
- Scripts and docs (`SETUP.md`, `start-linux.sh`, `start.bat`, `install.bat`, `okf/`) now target `tanstack-frontend/`.
- The HTTPS reverse proxy that lived at `frontend/https-proxy.js` was moved to `tanstack-frontend/https-proxy.js`; certificates now live under `tanstack-frontend/certs/` and the CA download is copied to `tanstack-frontend/public/oneflow-ca.crt`.
- The two Next-only job-card screens that had not been ported yet were added to TanStack at:
  - `/dashboard/production/processing/$id/jobs/new`
  - `/dashboard/production/processing/$id/jobs/$jobId/edit`
