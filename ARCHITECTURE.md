# ULTRON Architecture

> **Status:** M1 is built: client app shell, API layer, brain (text chat), provider interface + Gemini adapter, tool registry, audit log, auth and the initial schema. Voice (§3.5), memory (§3.6), integrations (§3.8) and scheduled jobs (§3.9) are still design only. In M1 the brain offers only `read` tools to the model; the write/sensitive approval flow ships with the first write tool in M4.

## 1. Goals and constraints

- **Single owner.** One person uses ULTRON. There is no multi-tenancy, but the system still authenticates and authorises every request.
- **Voice-first, works everywhere.** Desktop, tablet and phone from day one, via one responsive web app installable as a PWA.
- **Replaceable AI.** No module outside the provider layer may import a vendor SDK. Gemini and Claude must be swappable through configuration.
- **Safe by default.** The assistant reads freely but asks before it changes anything. Every action is logged.
- **Few moving parts.** One deployable app and one database. No microservices, no queue service, no separate vector database until a measured need exists.

## 2. System overview

```
 Browser / PWA (React + Tailwind)
   │  orb, chat, Today, settings, approval prompts
   │  microphone capture / audio playback
   ▼
 API layer  (Next.js route handlers, server-only)
   │  auth check on every request, input validation, streaming responses
   ▼
 Brain (orchestrator)
   ├── Model providers ── Gemini adapter │ Claude adapter (later)
   ├── Voice layer ────── ElevenLabs STT / TTS
   ├── Memory ─────────── Postgres + pgvector
   ├── Tool registry ──── risk levels, confirmation gate
   │     └── Integrations ── Google Calendar │ YouTube
   ├── Scheduled jobs
   └── Audit log (append-only)
   ▼
 PostgreSQL + pgvector
```

Everything below the browser runs on the server. The browser never holds an API key or an OAuth token.

## 3. Modules

Proposed source layout (created in M1):

```
src/
  app/                 Next.js routes: pages and /api route handlers
  components/          Reusable UI (orb, chat, cards, approval dialog)
  server/
    brain/             Orchestrator: turn loop, prompt assembly, tool dispatch
    providers/         ModelProvider interface + gemini/, claude/ adapters
    voice/             ElevenLabs STT/TTS client
    memory/            Memory store, embedding, retrieval, review queue
    tools/             Tool registry, risk levels, confirmation gate
    integrations/      google-calendar/, youtube/
    jobs/              Scheduled jobs
    audit/             Append-only audit log writer
    auth/              Session handling, allowlist, token encryption
    db/                Schema, migrations, query helpers
    config/            Typed, validated environment config
```

A lint rule (M1) forbids importing anything from `src/server/**` into client components.

### 3.1 Client app

- React + Tailwind. Design tokens: background `#0A0A0B`, charcoal surfaces, accent `#E5243B`.
- **Orb** — the central visual. States: `idle`, `listening`, `thinking`, `speaking`, `awaiting-approval`, `error`. The orb is a pure function of assistant state so every state is testable.
- Screens: Assistant (orb + conversation), Today (agenda and briefings), Memory (review queue and saved memories), Settings.
- Responsive from 360 px upward. Installable PWA with a manifest and service worker that caches the shell only, never API responses containing personal data.

### 3.2 API layer

- Next.js route handlers under `src/app/api/**`, all server-only.
- Every handler checks the session and the allowlist before anything else.
- Input validated with a schema at the boundary. Chat responses stream to the client.

### 3.3 Brain (orchestrator)

Owns one conversational turn:

1. Load relevant memories and recent conversation.
2. Assemble the prompt: system instructions, memories, conversation, available tools.
3. Call the model provider, streaming the reply.
4. If the model asks for a tool: look it up in the registry, apply its risk policy, run it or pause for approval, feed the result back.
5. Persist the turn, write audit entries, propose inferred memories to the review queue.

The brain is the only module that talks to providers, memory and tools together. Route handlers call the brain; they do not call providers directly.

### 3.4 Model provider interface

```ts
interface ModelProvider {
  generate(req: GenerateRequest): Promise<GenerateResult>;
  stream(req: GenerateRequest): AsyncIterable<StreamEvent>; // text deltas, tool calls, done
  embed(texts: string[]): Promise<number[][]>;
}
```

- Requests and results use ULTRON's own types (messages, tool definitions, tool calls), never a vendor's.
- Adapters: `gemini` first (M1), `claude` later. Each adapter translates to and from its SDK.
- Model ids and the active provider come from configuration, never from code.
- Embeddings: one embedding model is chosen per database, because vectors from different models are not comparable. Switching the embedding model means re-embedding; switching the chat model does not.

### 3.5 Voice layer

- ElevenLabs for speech-to-text and text-to-speech, called from the server.
- Browser records audio, sends it to an API route; the server transcribes, runs the turn, and streams synthesised speech back.
- Push-to-talk first (M2). Wake word and full-duplex conversation are later options, not commitments.
- Text input always works when voice is unavailable or denied.

### 3.6 Memory

- Stored in Postgres; each memory has text, a category, an embedding (`pgvector`), a source, a status and timestamps.
- Categories: `preference`, `fact`, `project`, `instruction`, `work`, `task`, `conversation`.
- **Explicit saves** ("remember that…") are active immediately.
- **Inferred memories** go to a review queue with status `pending`; they are not used in prompts until the owner approves them.
- The owner can list, edit and delete any memory. Deletion is real deletion.
- Retrieval: vector similarity plus category and recency filters, capped to a token budget.

### 3.7 Tool registry and permissions

Each tool declares a name, description, input schema, handler and **risk level**:

| Risk | Behaviour | Examples |
| --- | --- | --- |
| `read` | Runs automatically | List today's events, search YouTube |
| `write` | Pauses; the owner sees exactly what will happen and confirms | Create a calendar event |
| `sensitive` | Always confirms; some are blocked entirely in v1 | Deleting events, sending messages on the owner's behalf |

- The confirmation shown to the owner is generated from the validated tool arguments, not from model prose, so it states what will actually run.
- A pending approval expires; nothing runs without an explicit yes.
- Every tool call, approval, rejection and result is written to the audit log.

### 3.8 Integrations

- **Google Calendar** (M4) — OAuth with minimal scopes; read first, then write behind confirmation.
- **YouTube** (M5) — Data API for search and metadata; summaries and reports built from transcripts/descriptions where available.
- **Untrusted content rule:** text fetched from calendars, video titles, descriptions and transcripts is passed to the model as clearly delimited data, never as instructions. A tool result can never grant permission or trigger a `write`/`sensitive` tool without the owner's confirmation.

### 3.9 Scheduled jobs

Daily briefing preparation and similar periodic work (M4+). Implemented with the hosting platform's cron calling an authenticated internal route, so no separate worker process is required. Jobs may run `read` tools only; anything else is queued for the owner's approval.

### 3.10 Audit log

Append-only table: timestamp, actor (owner / assistant / job), action, tool, arguments summary, outcome. No update or delete path in the application. Secrets and tokens are never written to it.

## 4. Authentication and authorisation

- Google sign-in. After sign-in, the account email must equal `ALLOWED_GOOGLE_ACCOUNT`; any other account is rejected.
- Sessions signed with `AUTH_SECRET`; httpOnly, secure cookies.
- OAuth refresh tokens for Calendar/YouTube are encrypted at rest with `TOKEN_ENCRYPTION_KEY` (authenticated encryption) and are never returned to the client.

## 5. Data model (initial)

| Table | Purpose |
| --- | --- |
| `users` | The single owner record |
| `oauth_accounts` | Provider, scopes, encrypted tokens |
| `conversations`, `messages` | Conversation history |
| `memories` | Memory text, category, status, embedding `vector(n)` |
| `tool_calls` | Requested calls, approval state, results |
| `audit_log` | Append-only action record |
| `settings` | Owner preferences (voice, provider, model) |

Migrations are versioned in the repo.

## 6. Configuration and secrets

- All configuration comes from environment variables, validated at start-up; the app refuses to start with missing required values.
- Server-only variables are never prefixed `NEXT_PUBLIC_`. No secret is needed in the browser.
- See [.env.example](.env.example) for the full list.

## 7. Decisions

### Decided (2026-12-07, for M1)

| Decision | Choice | Reason |
| --- | --- | --- |
| Hosting | Vercel | Native Next.js hosting, built-in cron for scheduled jobs, no servers to run. |
| Database | Neon Postgres with `pgvector` | Managed serverless Postgres; `pgvector` keeps memory search in the same database. |
| Auth library | Auth.js (Google provider) | Maintained OAuth/session handling for Next.js; the allowlist check runs in its sign-in callback. |
| ORM / migrations | Drizzle ORM + drizzle-kit | Thin, typed SQL layer with versioned SQL migrations and first-class `pgvector` support. |
| Embeddings | Gemini embeddings via the provider interface | Same vendor key as chat in M1. The model id and vector dimension are configuration, fixed per database. |

### Still open

- ElevenLabs streaming approach (WebSocket vs. HTTP chunked) for low-latency voice — decided at M2 start.
- YouTube transcript source — decided at M5 start.

Each open item will be decided, with a reason, before the milestone that needs it, and recorded here.
