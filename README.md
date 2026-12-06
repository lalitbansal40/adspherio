# Adspherio

One platform to run, earn from and measure ads. Advertisers buy ad space, publishers earn from their websites, and the platform admin controls everything.

Monorepo: **MongoDB, Express, React, Node.js**, with **TypeScript** everywhere.

| Package           | What it is                                                                |
| ----------------- | ------------------------------------------------------------------------- |
| `apps/api`        | Node.js + Express 5 API (and, from FND-06, the background worker)         |
| `apps/web`        | React + Vite web app (admin, advertiser and publisher panels)             |
| `packages/shared` | Types, Zod schemas, constants, money and date utilities used by every app |
| `packages/ad-tag` | Tiny dependency-free script that publishers put on their websites         |

Planning documents:

- [Phase 1 task list](docs/phase-1-tasks.md)
- [Plans](docs/plans/)
- [Prompts](docs/prompts/)

## Prerequisites

- **Node.js 24**, for example `fnm install 24` or `nvm install 24`. The repo has an `.nvmrc`.
- **pnpm**: run `corepack enable`. The exact pnpm version comes from `packageManager` in `package.json`.
- **Docker** (Docker Desktop or OrbStack), for the local database, Redis, file storage and email.

## First run

```bash
pnpm install
pnpm infra:up                               # starts MongoDB, Redis, S3 storage, Mailpit
cp apps/api/.env.example apps/api/.env      # skip if it already exists
cp apps/web/.env.example apps/web/.env
pnpm dev                                    # builds shared, then starts api + web
```

Open http://localhost:5173. The page shows "Adspherio web is running" and the API health result.

## Commands

| Command                                      | What it does                                           |
| -------------------------------------------- | ------------------------------------------------------ |
| `pnpm dev`                                   | Builds `shared`, then runs every package in watch mode |
| `pnpm build`                                 | Production build of every package                      |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | Checks (CI runs the same)                              |
| `pnpm format` / `pnpm format:check`          | Prettier                                               |
| `pnpm infra:up`                              | Starts local services and waits until all are healthy  |
| `pnpm infra:down`                            | Stops local services (data is kept)                    |
| `pnpm infra:reset`                           | **Deletes all local data** and starts fresh            |
| `pnpm infra:logs`                            | Follows the logs of the local services                 |
| `pnpm gen:secret`                            | Prints a random secret for `.env` values               |

## Local URLs and ports

| Service             | URL / port            | Notes                                                            |
| ------------------- | --------------------- | ---------------------------------------------------------------- |
| Web app             | http://localhost:5173 | `/api/*` is proxied to the API                                   |
| API                 | http://localhost:4000 | `GET /health`                                                    |
| MongoDB             | `localhost:27017`     | Single-node replica set `rs0` (needed for transactions)          |
| Redis               | `localhost:6379`      | `maxmemory-policy noeviction`                                    |
| S3 storage (RustFS) | http://localhost:9000 | Buckets `adspherio-public` (public read) and `adspherio-private` |
| S3 console          | http://localhost:9001 | User `adspherio`, password `adspherio-dev-secret` (local only)   |
| Mailpit SMTP        | `localhost:1026`      | Catches every email sent locally                                 |
| Mailpit UI          | http://localhost:8026 | View the caught emails                                           |

All host ports can be changed with environment variables when running `pnpm infra:up`: `MONGO_PORT`, `REDIS_PORT`, `S3_PORT`, `S3_CONSOLE_PORT`, `MAILPIT_SMTP_PORT`, `MAILPIT_UI_PORT`.

### Tools

- **MongoDB Compass:** connect to `mongodb://localhost:27017/?directConnection=true`.
- **S3 console:** http://localhost:9001.
- **Mailpit:** http://localhost:8026.

## Environment variables

- Every app has an `.env.example`. Copy it to `.env` and change values only if needed. `.env` files are never committed.
- `apps/api/src/config/env.ts` validates every variable at startup. If something is missing, the API lists the problems and stops.
- `VITE_` variables in the web app are **public**: they are built into the browser bundle, so never put secrets there.

## Common problems

| Problem                                      | Fix                                                                                                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Cannot connect to the Docker daemon`        | Start Docker Desktop or OrbStack, then run `pnpm infra:up` again.                                                                                               |
| `port is already allocated`                  | Another app uses that port. Stop it, or start with another port, e.g. `MONGO_PORT=27018 pnpm infra:up`. Then update `apps/api/.env` to match.                   |
| `Unsupported engine` / wrong Node            | Run `fnm use` or `nvm use` in the repo (reads `.nvmrc`).                                                                                                        |
| MongoDB container keeps restarting           | MongoDB 8.0 and 8.3+ do not start on Linux kernels 6.19.0–7.0.13 (SERVER-121912). The compose file pins `mongo:8.2`, which works. Check with `pnpm infra:logs`. |
| API says `Invalid environment configuration` | Copy `apps/api/.env.example` to `apps/api/.env`, or add the variable it names.                                                                                  |

## Local storage note

MinIO's official Docker images are no longer publicly available, so local S3 storage uses **RustFS**, which is S3-compatible. The app only talks the S3 protocol, so staging and production use Cloudflare R2 with no code changes.
