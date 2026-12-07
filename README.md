# ULTRON

ULTRON is a personal, voice-first AI assistant for a single owner, in the spirit of JARVIS. It is meant to hold natural voice conversations, reason with a replaceable AI model, remember what matters, manage the calendar, summarise YouTube content, produce reports, and carry out approved tasks through connected services.

## Status

**Pre-development.** The repository was empty when it was audited on 2026-12-07 (no commits, code, config or dependencies), and it now holds documentation only. No application code has been written, no dependencies are installed, and none of the features described below work yet.

| Area | State |
| --- | --- |
| Architecture | Proposed — see [ARCHITECTURE.md](ARCHITECTURE.md) |
| Roadmap | Proposed — see [ROADMAP.md](ROADMAP.md) |
| Application code | Not started (awaiting owner approval) |
| CI / deployment | Not configured |

## Planned stack

These are decisions, not installed software. They become real in Milestone 1.

- **App:** one TypeScript Next.js web app (App Router), installable as a PWA on desktop, tablet and phone.
- **UI:** React + Tailwind CSS. Dark theme (`#0A0A0B` background), red accent (`#E5243B`), animated orb that shows assistant state.
- **Brain:** a server-only module that owns reasoning, memory, tool calls and permissions.
- **AI models:** behind a provider interface. Google Gemini first; Anthropic Claude as a second adapter. Model ids live in configuration.
- **Voice:** ElevenLabs for speech-to-text and text-to-speech.
- **Data:** PostgreSQL with the `pgvector` extension.
- **Auth:** Google sign-in, restricted to one allowlisted account.
- **Integrations:** Google Calendar, YouTube Data API.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — modules, boundaries, data model, security model.
- [ROADMAP.md](ROADMAP.md) — milestones M1–M6 with acceptance criteria.
- [DEVELOPMENT.md](DEVELOPMENT.md) — conventions, environment variables, how to work on the repo.
- [.env.example](.env.example) — the environment variables the app will need (names only).

## Security

Secrets are never committed. `.env` and its variants are git-ignored; copy `.env.example` to `.env.local` and fill it in locally. All API keys are used only on the server and are never shipped to the browser.
