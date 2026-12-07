# Developing ULTRON

Milestone 1 (Foundation) is the current code. See [ROADMAP.md](ROADMAP.md) for what is built and what is next.

## Prerequisites

- Node.js 24 (CI uses 24; `>=20.9` is the minimum Next.js supports)
- A Neon Postgres database (decided stack: Vercel + Neon, Auth.js, Drizzle — see [ARCHITECTURE.md §7](ARCHITECTURE.md#7-decisions)). `pgvector` is enabled in M3.
- A Google Cloud project with:
  - an OAuth 2.0 client (type "Web application") with redirect URIs `http://localhost:3000/api/auth/callback/google` and `https://<your-domain>/api/auth/callback/google`
  - a Gemini API key from Google AI Studio
- An ElevenLabs account (M2)
- Calendar (M4): enable **Google Calendar API**; add the scopes `.../auth/calendar.readonly` and `.../auth/calendar.events` to the OAuth consent screen; add the redirect URI `http://localhost:3000/api/connect/google/callback` (and the same path on the production domain); publish the consent screen to **In production** (Testing-mode refresh tokens expire after 7 days)
- YouTube (M5): create an API key restricted to **YouTube Data API v3** and set `YOUTUBE_API_KEY` (search only; video summaries work without it)
- Scheduled jobs (M5): set `CRON_SECRET` (16+ random characters) in Vercel; `vercel.json` schedules the morning brief (01:30 UTC = 07:00 IST) and end-of-day report (15:30 UTC = 21:00 IST). Locally, trigger with `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/jobs/daily-brief`

## First run

```bash
npm install
cp .env.example .env.local   # then fill it in
npm run db:migrate           # creates the tables in DATABASE_URL
npm run dev                  # http://localhost:3000
```

Generate the two local secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Run it once for `AUTH_SECRET` and once for `TOKEN_ENCRYPTION_KEY` — never reuse one value for both.

## Environment

The server validates the environment when it starts (`src/instrumentation.ts` → `src/server/config/env.ts`) and refuses to start, listing the variable **names** that are missing or invalid. `next build` does not need any secrets.

| Variable | Used by | Required |
| --- | --- | --- |
| `ULTRON_MODEL_PROVIDER` | Provider selection (`gemini`; empty = `gemini`) | M1 |
| `ULTRON_CHAT_MODEL` | Gemini chat model id | M1 |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini provider | M1 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in (Calendar in M4) | M1 |
| `ALLOWED_GOOGLE_ACCOUNT` | Single-owner allowlist | M1 |
| `DATABASE_URL` | Neon Postgres | M1 |
| `AUTH_SECRET` | Session encryption (≥ 32 chars) | M1 |
| `ULTRON_EMBEDDING_MODEL` | Embeddings | M3 |
| `ELEVENLABS_API_KEY` | Voice. Needs the Text to Speech, Speech to Text and Voices (read) permissions | M2 |
| `ELEVENLABS_VOICE_ID` | Default voice (George); the owner can change it in Settings | M2 |
| `ELEVENLABS_TTS_MODEL`, `ELEVENLABS_STT_MODEL` | ElevenLabs model ids for speech and transcription | M2 |
| `GOOGLE_MAPS_API_KEY` | Optional. Traffic-aware routes and place search (Places API (New), Routes API, Geocoding API). Without it: OpenStreetMap | Assistant mode |
| `TOKEN_ENCRYPTION_KEY` | OAuth tokens at rest (32 bytes, base64) | M4 |
| `YOUTUBE_API_KEY` | YouTube Data API v3 (search, video details) | M5 |
| `ULTRON_DAILY_GEMINI_REQUESTS`, `ULTRON_DAILY_TTS_CHARACTERS`, `ULTRON_DAILY_STT_REQUESTS` | Optional daily spend caps (defaults 600 / 40,000 / 400) | M6 |
| `CRON_SECRET` | Authenticates Vercel Cron calls to `/api/jobs/*` | M5 |

All of these are server-only. Never prefix them with `NEXT_PUBLIC_`. On Vercel, set them in Project → Settings → Environment Variables.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run locally |
| `npm run build` / `npm start` | Production build / serve it |
| `npm run lint` | ESLint (Next.js rules + client/server import boundary) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit and integration tests |
| `npm run db:generate` | Create a migration after changing `src/server/db/schema.ts` |
| `npm run test:e2e` | Playwright journeys and accessibility checks (desktop and phone) against a production build with mocked APIs. Run `npm run build` first. `PLAYWRIGHT_CHROMIUM_PATH` reuses an installed Chromium |
| `npm run check:bundle` | Performance budget: gzipped client JS (run after a build) |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` (over Neon's HTTP driver; reads `.env.local`) |

CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests and a secret-free build; fails if secret variable names appear in the client bundle; and fails if the schema changed without a migration.

## Code layout

```
src/
  app/                  routes: (app)/ pages behind sign-in, signin/, api/chat, api/auth
  components/           client UI: orb, shell (nav rail / bottom bar), assistant view, voice engine, settings, empty states
  lib/chat-events.ts    event types + NDJSON reader shared by server and client
  lib/voice/            sentence chunking, audio level, voice activity detection (pure, tested)
  server/               server-only (each module imports "server-only")
    config/env.ts       env validation
    auth/               Auth.js config, allowlist, token encryption
    db/                 Drizzle schema + Neon client
    providers/          ModelProvider interface + gemini/ adapter
    brain/              chat turn orchestration, system prompt, conversation store
    tools/              registry with risk levels + built-in tools
    audit/              append-only audit writer
    status/             real connection status for Settings
    voice/              ElevenLabs speech-to-text / text-to-speech client, limits, transcript cleanup
    geo/                place search and driving routes: Google Maps Platform or OpenStreetMap
    settings/           validated owner preferences (e.g. chosen voice)
drizzle/                SQL migrations (generated + custom)
```

## Dependencies and why

Runtime:

| Package | Why |
| --- | --- |
| `next`, `react`, `react-dom` | The app framework (decided architecture). |
| `next-auth` (v5, `5.0.0-beta.32`, pinned) | Auth.js for Next.js App Router: Google OAuth, encrypted JWT sessions. v5 is the line that supports the App Router `auth()` API; it is still tagged beta, so it is pinned exactly and upgraded deliberately. |
| `@google/genai` | Google's official Gemini SDK; used only inside `src/server/providers/gemini/`. |
| `drizzle-orm` | Typed SQL queries and schema (decided). |
| `@neondatabase/serverless` | Neon's HTTP driver — works in serverless functions without connection pooling setup. |
| `zod` | Validation for env, request bodies and tool arguments. |
| `server-only` | Makes the build fail if a server module is imported into client code. |

Development:

| Package | Why |
| --- | --- |
| `typescript` (5.9) | Type checking. Pinned to 5.9 because `eslint-config-next` 16.5 only supports TypeScript below 6.1, and the 7.x native compiler is untested with Next.js tooling here. |
| `tailwindcss`, `@tailwindcss/postcss` | Styling and design tokens (decided). |
| `eslint`, `eslint-config-next` | Linting, including the client/server import rule. |
| `drizzle-kit` | Generates and applies migrations. |
| `vitest`, `jsdom`, `@testing-library/react` | Unit/integration tests and component tests for the orb. |
| `@playwright/test`, `@axe-core/playwright` | End-to-end journeys in a real browser and automated WCAG checks (M6). |
| `@types/node`, `@types/react`, `@types/react-dom` | Type definitions. |

No other dependencies. Icons are inline SVG; fonts come from `next/font` (Geist). The particle orb is plain WebGL (`src/components/orb/particle-renderer.ts`, about 200 lines, with MIT-licensed simplex noise inlined) rather than three.js. That saves about 150 KB of client JS, keeps the bundle within budget, and the effect only needs one point draw and one line draw. In development, `/dev/orb` shows all six states side by side; it returns 404 in production. M2 voice adds none: ElevenLabs is called over plain `fetch` from `src/server/voice/elevenlabs.ts`, and the browser uses the built-in MediaRecorder and Web Audio APIs.

## Conventions

- **TypeScript strict mode** everywhere, with `noUncheckedIndexedAccess`.
- **Server/client boundary:** anything that touches secrets, providers, the database or integrations lives in `src/server/`, starts with `import "server-only"` where it has side effects, and is never imported by `src/components/` (lint-enforced).
- **No vendor SDKs outside adapters.** Gemini/Claude SDKs only in `src/server/providers/<name>/`; Google APIs only in `src/server/integrations/` (from M4).
- **Every tool declares a risk level.** New `write`/`sensitive` tools need a test proving they don't run without approval.
- **Untrusted content** from tools and integrations is passed to the model as tool results (data), never appended to the system prompt.
- **Audit log** is append-only; a database trigger rejects UPDATE/DELETE/TRUNCATE.
- **Dependencies:** add one only with a stated reason, recorded in the table above.
- **No placeholder features.** Screens for later milestones show an honest empty state.

## Secrets checklist

- `.env*` files are git-ignored (except `.env.example`).
- Never paste keys into issues, PRs, logs or chat.
- If a key is ever committed, rotate it immediately; removing it from history is not enough.
