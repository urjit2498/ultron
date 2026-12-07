# Developing ULTRON

> The application has not been scaffolded yet. This guide sets the conventions the code will follow from Milestone 1. Commands below become available once M1 lands.

## Prerequisites (from M1)

- Node.js LTS and a package manager (npm unless decided otherwise in M1)
- A Neon Postgres database with the `pgvector` extension enabled (decided stack: Vercel + Neon, Auth.js, Drizzle — see [ARCHITECTURE.md §7](ARCHITECTURE.md#7-decisions))
- A Google Cloud project with an OAuth client and the Generative Language, Calendar and YouTube Data APIs enabled as each milestone needs them
- An ElevenLabs account (from M2)

## Environment

1. Copy `.env.example` to `.env.local`.
2. Fill in the values locally. Never commit them.
3. The app validates the environment at start-up and lists anything missing.

| Variable | Used by | Milestone |
| --- | --- | --- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini provider | M1 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in, Calendar OAuth | M1 / M4 |
| `AUTH_SECRET` | Session signing | M1 |
| `ALLOWED_GOOGLE_ACCOUNT` | Single-owner allowlist | M1 |
| `DATABASE_URL` | Postgres connection | M1 |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | Voice | M2 |
| `TOKEN_ENCRYPTION_KEY` | Encrypting OAuth tokens at rest | M4 |
| `YOUTUBE_API_KEY` | YouTube Data API | M5 |

All of these are server-only. Never prefix them with `NEXT_PUBLIC_`.

## Planned scripts (M1)

| Script | Purpose |
| --- | --- |
| `dev` | Run the app locally |
| `build` | Production build |
| `typecheck` | `tsc --noEmit` |
| `lint` | ESLint, including the client/server import boundary |
| `test` | Unit and integration tests (Vitest) |
| `test:e2e` | Playwright end-to-end tests |
| `db:migrate` | Apply database migrations |

## Conventions

- **TypeScript strict mode** everywhere.
- **Server/client boundary:** anything that touches secrets, providers, the database or integrations lives in `src/server/` and is never imported by client components.
- **No vendor SDKs outside adapters.** Gemini/Claude SDKs only in `src/server/providers/<name>/`; Google APIs only in `src/server/integrations/`.
- **Every tool declares a risk level.** New `write`/`sensitive` tools need a test proving they don't run without approval.
- **Untrusted content** from integrations is wrapped and labelled as data before it reaches a prompt.
- **Dependencies:** add one only with a stated reason in the PR description.
- **No placeholder features.** A screen or tool that doesn't work isn't merged as if it does.
- **Small PRs** per milestone slice, each with tests.

## Branches and commits

- Work on feature branches; the default branch stays deployable.
- CI (from M1) must pass before merge: typecheck, lint, tests, build.

## Secrets checklist

- `.env*` files are git-ignored (except `.env.example`).
- Never paste keys into issues, PRs, logs or chat.
- If a key is ever committed, rotate it immediately; removing it from history is not enough.
