<p align="center">
  <img src="docs/images/ultron-orb.png" alt="ULTRON's particle orb: a red cloud of glowing particles and fine strands around a white-hot core, on black" width="800">
</p>

<h1 align="center">ULTRON</h1>

<p align="center">A personal, voice-first AI assistant for one owner, in the spirit of JARVIS.</p>

ULTRON holds natural spoken conversations, remembers what matters to you, knows your calendars, summarises YouTube videos, prepares daily briefings and runs reusable skills. It acts only with your approval. It runs as a responsive web app on desktop, tablet and phone.

## Status

**Built and running locally. Not yet deployed.** Everything below is merged into `main` and covered by unit and browser tests. Deployment to Vercel and the Telegram channel are paused for now.

## What ULTRON can do

| Area | What works today |
| --- | --- |
| **Voice** | Tap the orb once and talk hands-free. ULTRON sends when you pause, answers aloud sentence by sentence in an ElevenLabs voice (George by default), then listens again. You can talk over it to interrupt. It understands English, Hindi and Hinglish. |
| **Command center** | The Home dashboard has the orb in the centre and a "Talk to ULTRON" bar. Panels show Today, quick commands, a live activity feed, memory, skills and system status. Every panel shows real data or an empty state that says how to fill it. |
| **Memory** | Say "remember that…" to save something immediately. Memories ULTRON suggests wait for you to keep them. You can search by meaning, edit, pin and delete them, and keep a "Who I am" profile that ULTRON uses on every turn. |
| **Calendars** | Connect several Google accounts (Work, Personal) and see calendars shared with them, plus read-only calendars added by secret iCal link. Everything appears on one colour-coded timeline, with clash checks and free-time search across all of them. Creating or moving an event always asks first and names the calendar it will use. |
| **YouTube** | Summarise a video from its link, search videos and channels, and save collections. |
| **Reports** | A morning briefing and an end-of-day report, on request or on a schedule once deployed, with read-aloud. |
| **Skills** | Named routines with a trigger phrase, instructions and allowed tools. Built-in skills: "brief me", "prepare for my next meeting", "summarise this video" and "wrap up my day". You can create your own. They follow the same approval rules. |
| **Location** | With your permission, ULTRON answers "how far is…" with road distance and travel time, using OpenStreetMap by default or Google Maps if a key is configured. |
| **Models** | The AI model sits behind a provider interface. Gemini is used today, with an automatic fallback model when Google is overloaded. Claude can be added as another adapter. |

## The orb

The orb shows what ULTRON is doing: idle, listening, thinking, speaking, awaiting approval, and error. It reacts to your microphone while listening and to the voice while speaking. It is drawn with WebGL and falls back to a still glow for reduced-motion settings or devices without WebGL.

<p align="center">
  <img src="docs/images/orb-states.png" alt="The orb in its six states: idle, listening, thinking, speaking, awaiting approval and error" width="800">
</p>

## Principles

- **Voice first, screen second.** Every core job works by talking. The screen confirms and lets you correct.
- **Real or nothing.** No fake activity, gauges or "connected" badges.
- **Ask before acting.** Reading runs automatically once authorised. Anything that writes, sends or deletes needs your explicit yes, and is recorded in an append-only audit log.
- **Memory you control.** You can review, edit or delete anything ULTRON remembers.
- **Replaceable parts.** The model, voice provider and each integration sit behind an interface.

## Stack

- **App:** TypeScript, Next.js 16 (App Router), React 19 and Tailwind CSS 4. It is installable as a PWA.
- **Brain:** server-only modules in `src/server/` own reasoning, tools, memory, approvals and permissions.
- **AI:** Gemini or any OpenAI-compatible local server (Ollama) through the `ModelProvider` interface. Model ids come from configuration, never code.
- **Voice:** ElevenLabs, or a local Speaches server (Whisper and Kokoro), called only from the server.
- **Search and video:** Gemini, or self-hosted SearXNG and yt-dlp transcripts.
- **Data:** Neon or local Postgres with `pgvector`, through Drizzle ORM.
- **Auth:** Auth.js v5 with Google, limited to one allowlisted account. OAuth tokens are encrypted at rest.
- **Safety:** daily spend caps for model and voice use, rate limits on API routes, a strict content security policy and a client-bundle secret scan in CI.

## Getting started

Requires Node.js 20.9 or later.

```bash
npm install
cp .env.example .env.local   # fill in your own values; never commit them
npm run db:migrate
npm run dev                  # http://localhost:3000
```

[DEVELOPMENT.md](DEVELOPMENT.md) explains every environment variable and the Google Cloud settings that calendars and YouTube need.

**Free and local:** [docs/LOCAL.md](docs/LOCAL.md) runs ULTRON with no paid service (Ollama, Speaches, SearXNG, yt-dlp and Postgres in Docker), including where to get each remaining key.

### Checks

```bash
npm run lint && npm run typecheck && npm test && npm run build
npm run test:e2e   # browser tests (Playwright)
```

## Roadmap

Not built yet: the Telegram channel, deployment to Vercel, which also enables scheduled reports and backups, and later ideas such as a "Hey ULTRON" wake word, live captions while you speak, Gmail and meeting summaries. See [ROADMAP.md](ROADMAP.md).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): modules, boundaries, data model, security model and decisions.
- [ROADMAP.md](ROADMAP.md): milestones with acceptance criteria.
- [DEVELOPMENT.md](DEVELOPMENT.md): setup, conventions, dependencies and why each one is there.
- [docs/LOCAL.md](docs/LOCAL.md): running on free, open-source local services; keys and secrets step by step.
- [.env.example](.env.example): environment variable names, with no values.

## Security

Secrets are never committed. `.env` and its variants are git-ignored. All API keys are used only on the server and are never sent to the browser.
