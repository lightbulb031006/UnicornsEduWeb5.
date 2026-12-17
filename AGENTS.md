# AGENTS.md — UnicornsEduWeb5

Instructions for coding agents working in this monorepo. Keep changes minimal, follow existing patterns, and keep documentation in sync.

## Source of truth (read first)

- `docs/README.md`: monorepo snapshot & what exists.
- `docs/Cách làm việc.md`: commands, stack, and working conventions.
- `docs/UI-Schema.md`: design tokens / theme / UI conventions.
- `docs/Database Schema.md`: Prisma schema source of truth (`apps/api/prisma/schema/`).
- `docs/pages/`: route specs (especially when implementing new pages).
- `docs/CHANGELOG.md`: changelog conventions (update when preparing to commit/push).

## Monorepo basics

- **Apps**
  - **Frontend**: `apps/web` (Next.js 16, React 19, Tailwind v4)
  - **Backend**: `apps/api` (NestJS)
- **Preferred commands (from repo root)**
  - Dev: `pnpm dev` or `bun run dev` (all) or `pnpm --filter web dev` / `pnpm --filter api dev`
  - Types: `pnpm check-types` (and for web: `pnpm --filter web exec tsc --noEmit`)
  - Lint: `pnpm lint` or `pnpm --filter web lint`
- **Dependency installation**
  - Local: `bun install` or `pnpm install` from repo root. Root `package.json` lists `workspaces: ["apps/*", "packages/*"]` so Bun links `apps/web` and `apps/api` (same glob as `pnpm-workspace.yaml`). `bun.lock` is gitignored; committed lockfile remains `pnpm-lock.yaml`.
  - Install dependencies inside the app scope (recommended):
    - `cd apps/web && pnpm add <pkg>` (or `bun add <pkg>`)
    - `cd apps/api && pnpm add <pkg>` (or `bun add <pkg>`)
  - Do **not** create/use a project-local `.pnpm-store`. Prefer a global pnpm store.

## Documentation sync (mandatory)

When code changes affect behavior, **update the matching docs in the same task**. Do not finish with docs out of sync.

- Prisma schema changes under `apps/api/prisma/schema/` → update `docs/Database Schema.md`
- API endpoints / DTOs / auth flow changes → update the relevant API docs in `docs/`
- Env/config/runtime dependency changes → update `.env.example` and setup docs
- Architecture/module boundary changes → update relevant architecture docs / README

## Keep agent instructions up to date (mandatory)

If you change project workflow/conventions for agents (commands, required checks, FE/BE constraints, docs process), **update this file (`AGENTS.md`) in the same task** so instructions match reality.

## Agent skills

- **Issue tracker**: use local markdown issues under `.scratch/` unless the user explicitly asks to publish to GitHub. See `docs/agents/issue-tracker.md`.
- **Triage labels**: use the canonical triage labels documented in `docs/agents/triage-labels.md` (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). All five exist on the repo.
- **Domain docs**: single-context — one `CONTEXT.md` glossary plus `docs/adr/` at the repo root, read alongside the docs listed in Source of truth. See `docs/agents/domain.md`.

## Branching and upstream synchronization (Math fork)

- Use `codex/` branches for new feature work unless the user specifies another branch.
- A user-requested sync from the Tin repository may merge `upstream/main` into local `main`, after backing up the current Math tip and uncommitted work, resolving conflicts and running the relevant checks.
- Keep Math receipt/email/watermark branding, session permissions and deployment configuration. Shared app branding (`BrandLogo`, `BrandLogoLockup`, auth/home/sidebar appearance) follows the upstream UNI design; do not retain obsolete UI overrides under the Math-branding exception. Do not run upstream data-repair migrations on the Math database without a read-only impact check and explicit deployment authorization. See `docs/ops/upstream-sync-math-2026-10-02.md`.
- October 2026 one-time tuition backfills also target course names `THPTQG`/`PREVOI` and Tin class/student IDs. Math preflight stops when any target exists while these migrations are pending; investigate impact before deployment. See `docs/ops/upstream-sync-math-2026-10-08.md`.
- The November Tin password reset and targeted tuition refund are gated by the Math preflight. Math uses `LMS_PROFILE=math` and its existing managed DB/Storage. See `docs/ops/upstream-sync-math-2026-11-05.md`.
- Pulling/merging source locally does not authorize pushing a release or deploying. GitHub Actions on this fork can deploy on push, so only push when the user requests publication/deployment.
- Deployment takes an exclusive `flock`, uses a private Docker credential directory, and pulls all API/Web/nginx images before preflight or container replacement. Keep the Math backup/rehearsal gate between image pulls and production migration; do not stop nginx during image pulls or preflight. See `docs/ops/upstream-sync-math-2026-12-17.md`.
- The Math inspector reports December migration targets in `releaseImpact` (THPT recording courses, lesson-task milestone count, existing OJ class URLs) using read-only queries before backup/rehearsal. Review this report with the existing financial/count checks during rollout.
- The original Tin repo's `dev` slice/review workflow remains applicable to work targeting that upstream repository, not this Math source-sync operation.

## Frontend rules (`apps/web`) (mandatory)

- **Backend communication**: use **TanStack Query** (`useQuery` / `useMutation`) for all server state.
  - Use the shared Axios client at `apps/web/lib/client.ts`.
  - Avoid raw `useEffect` fetch patterns for server state.
- **BE-first business logic**: frontend must not own authoritative business rules or derived server facts.
  - Do not calculate financial totals, unpaid/paid summaries, tuition/allowance formulas, effective package values, or cross-record membership diffs in FE when those values affect persisted data or decision-making.
  - Do not fetch broad datasets and then apply required filtering/authorization/business classification in FE if BE can enforce it; add/query a backend endpoint instead.
  - FE may only do presentation-only derivations (formatting, labels, local UI sorting of already-authoritative data, optimistic form state). If the derived value could change what is saved, shown as official totals, or used to decide permissions/workflow, it belongs in BE.
- **Design quality (mandatory for FE work)**:
  - Review touched UI against **Web Interface Guidelines** (source: `https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md`) and fix violations before finalizing.
  - Follow a “frontend-design” approach: commit to a clear aesthetic direction, refine typography/spacing, avoid generic UI output.
- **Mock data for UI-first work (preferred)**: if backend data is not required yet, create page-local mock data directly inside the relevant `apps/web/app/**/page.tsx` to render UI immediately. When switching to real data, replace the mock with TanStack Query + DTOs in `apps/web/dtos/`.
- **Notifications**: use **Sonner** for success/error toasts (avoid inline alert blocks unless explicitly required).
- **UI components**: prefer **shadcn/ui** components; compose/extend before hand-rolling new components.
- **Dialogs / confirms**: do **not** hand-code overlay modals (`<div className="fixed inset-0">`) or `window.confirm`. Form/content overlays use `apps/web/components/ui/ResponsiveDialog.tsx` (role=dialog, focus trap, Escape, body scroll lock, mobile edge padding). Destructive/yes-no prompts use `apps/web/components/ui/ConfirmDialog.tsx` (composes shadcn `AlertDialog`). Backdrop/Escape on a dirty form must confirm before discarding.
- **Native temporal inputs**: use shared `apps/web/components/ui/DateInput.tsx` and `MonthInput.tsx` for native date/month fields so clicking the whole input opens the picker. Use shared `TimeInput.tsx` for time-of-day fields: **24h** UI (display `HH:mm`, value `HH:mm:ss` with seconds `00`, minute grid 15′); empty/create start prefills via `currentTimePrefillValue()` (minutes snapped to nearest 15′) unless `prefillEmpty={false}` (optional open time, e.g. practice lần giao); picker commits update the field draft immediately; clicking the whole field or the clock button opens an inline dual scroll-column hour/minute picker (no nested select); typed/off-grid minutes (e.g. `10:07`) stay as-is — do not floor to the 15′ grid on load; see `docs/adr/2026-07-28-timeinput-24h-minute-precision.md`.
- **Dropdowns**: for simple single-select dropdowns, use the shared upgraded dropdown at `apps/web/components/ui/UpgradedSelect.tsx` instead of native `<select>`.
  - Keep a custom combobox/listbox only when the UX truly needs search, multi-select, async suggestions, or richer option content.
- **Mobile-first**: implement for small screens first, then add larger breakpoints.
- **Protected sidebar prefetch**: sidebar links in protected shells (`AdminSidebar`, `StaffSidebar`, `StudentSidebar`) should use `prefetch={false}` to avoid background prefetch triggering `apps/web/proxy.ts` and creating `/auth/session` request bursts.
- **Protected proxy verification**: `apps/web/proxy.ts` should verify auth on direct protected document navigations, but skip Next App Router internal RSC/prefetch requests (`RSC`, `_rsc`, `next-router-state-tree`, `next-router-prefetch`) so dashboard tab/query changes do not call `/auth/session`.
- **Route parity**: if you change anything in `apps/web/app/admin/**` (UI, behavior, permissions, shared components), review and update the corresponding `staff` and/or `student` routes/features that rely on the same domain behavior so experiences don’t diverge.
- **Workspace access matrix**: if you change admin/staff/student role gates, proxy redirects, sidebar visibility, or backend role decorators, update `docs/pages/README.md` and the matching route spec (`docs/pages/admin.md`, `docs/pages/staff.md`, or `docs/pages/student.md`) in the same task.
- **DTOs/enums location**: define all frontend DTOs/enums in `apps/web/dtos/` (do not define ad-hoc types in pages or `lib/apis/*`).

## Backend rules (`apps/api`) (mandatory)

- **Swagger decorators**: every controller should include appropriate decorators:
  - `@ApiTags()`, `@ApiOperation()`, `@ApiResponse()`, `@ApiBody()`, `@ApiParam()`, `@ApiCookieAuth()` (when needed)
- **DTO style**: use **interfaces** for request/response types (follow project convention).
- **Input validation at boundaries**: validate/normalize incoming data at controllers/pipes/services as appropriate.
- **Prisma client sync**: after changing Prisma schema or Prisma package versions, use workspace-local scripts (`pnpm --filter api db:generate`, `pnpm --filter api build`, etc.). Do **not** use a global Prisma CLI because `apps/api/generated/` must match the Prisma version installed in this workspace.
- **CD Prisma behavior**: GitHub Actions deploy runs `prisma migrate deploy` on each enabled VPS instance (via `scripts/gha-deploy-instance-remote.sh`) after pulling the API image and before recreating services. The migrate step temporarily sets `DATABASE_URL=$DIRECT_URL` inside the container; **runtime API** still connects via PgBouncer using `DATABASE_URL` in `PrismaService`. Each instance `.env` must set `DIRECT_URL` when `DATABASE_URL` uses PgBouncer transaction pooler. Do not run `prisma migrate dev` in CD.
- **Prisma migrations on shared DBs**: do **not** run `prisma migrate dev` against shared/staging/production Supabase databases. Use `pnpm --filter api db:migrate` only on a disposable local dev database, and use `pnpm --filter api db:deploy` to apply committed migrations to shared environments without reset prompts.
- **Prisma drift fixes**: treat committed Prisma schema + migrations as the only supported database shape. If an environment has manual/legacy drift (for example stray legacy columns/tables), fix it with a committed migration and run `pnpm --filter api db:deploy` before rolling the API code; do **not** add runtime compatibility writes just to tolerate drift.

- **Math CD preflight**: before production migrations, `scripts/math-release-preflight.sh` checks Tin repair IDs read-only, saves a private public-schema backup on the VPS and rehearses the release migrations in a disposable PostgreSQL container with no external network. Verify core counts and financial digests; allow only the exact account/profile additions predicted by the two committed backfill migrations. Tin-only migration `20261025090000_reset_student_passwords` is allowlisted for Math: only after backup + rehearsal pass, CD records it applied with `prisma migrate resolve` so its credential-reset SQL never runs on Math. Do not add another skip without an explicit impact review, rehearsal path and documentation. A failed check stops rollout while the current nginx remains running. Never bypass this gate without investigating its output; see `docs/ops/upstream-sync-math-2026-10-02.md`.

## Quality & safety checklist

- Keep changes focused on the requested scope.
- Validate inputs at system boundaries; avoid OWASP Top 10 pitfalls.
- Prefer editing existing files/components over creating new ones.
- After substantive edits, run typecheck/lint/test commands relevant to the touched app(s).
- If docs should change, update them before finishing.
