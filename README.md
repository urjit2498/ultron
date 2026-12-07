# ULTRON

ULTRON is a personal, voice-first AI assistant for a single owner, in the spirit of JARVIS. It is meant to hold natural voice conversations, reason with a replaceable AI model, remember what matters, manage the calendar, summarise YouTube content, produce reports, and carry out approved tasks through connected services.

## Status

**Milestone 1 (Foundation) — built, not yet deployed.** It has not been run against real Google, Gemini or Neon credentials yet.

What works in M1:

- Google sign-in limited to one allowlisted account; every page and API route checks it.
- Responsive shell: nav rail on tablet/desktop, bottom bar on phones; installable as a PWA (manifest + icon).
- Text chat with streamed replies from Gemini, persisted to Postgres; the last conversation is restored on reload.
- A provider interface (`generate` / `stream` / `embed`) with a Gemini adapter; the model id comes from configuration.
- Tool registry with risk levels (`read` / `write` / `sensitive`); one `read` tool (current date/time). Only `read` tools are offered to the model until the approval flow ships.
- Append-only audit log for sign-ins, chat turns and tool calls.
- Settings shows real connection status (live database check; other services report "key set" or "not configured", never a fake "connected").
- Start-up environment validation; CI for lint, typecheck, tests, build and a client-bundle secret scan.

Not yet built: voice (M2), memory (M3), calendar (M4), YouTube and reports (M5), production hardening (M6). Those screens show empty states. See [ROADMAP.md](ROADMAP.md).

## Stack

- **App:** TypeScript Next.js 16 (App Router), React 19, Tailwind CSS 4. Hosted on Vercel.
- **Brain:** server-only modules in `src/server/` own reasoning, tools and permissions.
- **AI models:** behind `ModelProvider`; Gemini now, Claude as a later adapter.
- **Data:** Neon Postgres via Drizzle ORM; `pgvector` from M3.
- **Auth:** Auth.js v5 with Google.

## Getting started

See [DEVELOPMENT.md](DEVELOPMENT.md) for prerequisites, environment variables and scripts.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — modules, boundaries, data model, security model, decisions.
- [ROADMAP.md](ROADMAP.md) — milestones M1–M6 with acceptance criteria.
- [DEVELOPMENT.md](DEVELOPMENT.md) — setup, conventions, dependencies and why.
- [.env.example](.env.example) — environment variable names (no values).

## Security

Secrets are never committed. `.env` and its variants are git-ignored; copy `.env.example` to `.env.local` and fill it in locally. All API keys are used only on the server and are never shipped to the browser.
