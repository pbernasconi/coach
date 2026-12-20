# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Rules

- **Schema changes** go through migrations: read DATABASE.md before you edit `src/db/*schema*.ts` or touch a
  database.
- **UI components** come from `@kobo/web` (`web-standards/kobo-web`, an npm workspace) when it has one. A new
  reusable component goes there first, under its CONVENTIONS.md. `npm run check:changed` checks it too.
- **Pages, loaders and database times** follow RELIABILITY.md: the deploy check renders every page and rolls
  back a deploy that breaks one.

## What Coach is

A personal training app for one athlete (the owner is the first row in `users`; RELIABILITY.md has the rules for
pages and loaders). It plans endurance and strength training and shows what was done. Live at
https://coach.paolobernasconi.com (Vercel Hobby, Neon Postgres with hard monthly quotas, Clerk sign-in).

- **Pages** (`src/app/(dashboard)/`): Performance (`/`), Plan (`/plan`, the month calendar; `/plan/week`, weekly planning), Lift
  (`/lift/templates` browses and edits the Lift templates, `src/lib/lift/templates.ts`, shared with Coach chat), Goals, Health
  (vitals, labs, DEXA at `/health/dexa`), Settings, and an activity page (`/activities/[id]`).
- **Data in**: Strava (webhook and `sync.yml`), Garmin (`garmin.yml`, a Python job), the Lift iPhone app
  (`lift/`, its own sync), Google Calendar, Function Health (`function.yml`, by hand), the bathroom scale
  (`devices/scale-bridge/`, an ESP32), BodySpec DEXA scans (OAuth from Settings, daily in `sync.yml`). COACH-API.md has every
  route and source.
- **Planning**: one planner on the Claude API in Coach (`src/lib/planner/`, prompts in `src/lib/planner/prompts/`): the
  planning screen (`/plan/week`, the navbar's Plan pill) and a Sunday evening run plan weeks and check-ins; Paolo accepts each plan (COACH.md).

## Code map

| Where | What |
| --- | --- |
| `src/lib/strava-sync/` | Strava sync, TSS (`tss.mjs`), thresholds, training load (CTL/ATL/TSB, `load.mjs`), OAuth |
| `src/lib/activity/` | The activity page: on-demand fetch, stream maths (zones, GAP, best efforts) |
| `src/lib/performance/` | Peak powers and run times, PMC, projection, events |
| `src/lib/plan/`, `src/lib/workouts/` | The plan calendar and the structured workout bank (.zwo, Garmin) |
| `src/lib/vitals/` | Garmin and Function Health data, readiness |
| `src/lib/lift-sync/`, `src/lib/lift-dashboard/` | Lift's sync protocol and the web Lift pages |
| `src/db/` | Drizzle schemas (DATABASE.md) |
| `devices/scale-bridge/` | ESP32 firmware that posts Renpho scale weigh-ins to Coach (PlatformIO, its README) |
| `scripts/` | CLI jobs and the integration tests (`scripts/README.md`) |

Pure logic is in `.mjs` files with a `*.test.mjs` next to them (`npm test`, no database). The core maths files
(`tss.mjs`, `load.mjs`, `stats.mjs`) are type-checked with `// @ts-check`. Code that needs Postgres is tested in
`scripts/integration/` on a local Postgres (`npm run test:integration` with `DATABASE_DRIVER=pg`).

## Commands

```bash
npm run dev          # never against production: .env.local points at it (DATABASE.md)
npm run check:changed   # while you work: types (tsgo), lint and tests for what changed against origin/main
npm test             # unit tests
npm run typecheck    # tsgo
npm run lint         # cached
npm run test:integration   # DATABASE_URL=<local Postgres> DATABASE_DRIVER=pg
```

While you work and before you push, run `npm run check:changed` (seconds). Do not run the full checks locally (full
lint, `npm run check -w @kobo/web`, `npm run test:integration`, `npm run build`): CI (`web.yml`) runs them on every
pull request. Run one only to reproduce a CI failure. `TEST_WORKERS` sets the test worker count (4).

`.tsx` files use PascalCase names (`MonthCalendar.tsx`).
