# ULTRON Architecture

> **Local providers:** every paid service now has a free, local alternative behind the same interface, chosen per capability by configuration: brain and embeddings (OpenAI-compatible, e.g. Ollama), voice (Speaches), search (SearXNG), video (yt-dlp transcripts) and database (any Postgres). See [docs/LOCAL.md](docs/LOCAL.md).
>
> **Status:** M1 and M2 are built: app shell, API layer, brain (text and voice turns), provider interface + Gemini adapter, voice layer (ElevenLabs), tool registry, audit log, auth and the schema. Memory (§3.6), integrations (§3.8), scheduled jobs (§3.9) and the planned profile, skills and channels (§3.11) are design only. The brain offers only `read` tools to the model; the write/sensitive approval flow ships with the first write tool in M4.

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
   ├── Model providers ── Gemini adapter │ OpenAI-compatible adapter (Ollama, local) │ Claude adapter (later)
   ├── Voice layer ────── ElevenLabs STT / TTS │ OpenAI-compatible (Speaches: Whisper + Kokoro, local)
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
    voice/             SpeechProvider: ElevenLabs or OpenAI-compatible (Speaches) STT/TTS
    search/            SearXNG web search + safe page fetcher
    video/             yt-dlp captions/audio + transcript-based summaries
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

### 3.1a Command center and particle orb

- **Home is a command center.** At 1280 px and wider it has three columns:
  - left: Today and Quick commands
  - centre: the orb, with the date and time above it
  - right: Live feed, Memory and Systems with usage
  Tablets get two columns. Phones keep the full-screen orb, with the panels as swipeable cards below it.
- **Real data only.** Every panel comes from real data (`src/server/dashboard/load.ts`): the calendar agenda, the audit log turned into plain words (`activity.ts`), pending approvals and suggestions, memory counts, connection states, and spend against the cap. Each source has a 3–3.5 s timeout, and an empty panel shows the action that fills it. There are no simulated gauges or agents.
- **Quick commands** send a `ultron:command` window event, which the assistant handles: start voice, ask, or open the keyboard with text filled in.
- **Weather** comes from `/api/weather`, which calls Open-Meteo (no key) with the device location for that request only. It's hidden when location is denied.
- **The orb** is a WebGL 1 point cloud with no library:
  - 14k particles on desktop, 5k on phones and low-core devices, plus about 170 filament strands
  - in the vertex shader, simplex noise churns the cloud and swirls the inner particles, and the live `--orb-level` ripples the surface
  - each of the six states has its own parameters (`particle-params.ts`), and the renderer eases between them
  - additive blending, a white-hot core fading through `#E5243B` to transparent, and amber for errors
  - it pauses when the tab is hidden or the orb is off-screen, and draws one still frame under reduced motion
  - without WebGL, the CSS orb stays in place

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

### 3.5 Voice layer (built in M2)

```
mic ──MediaRecorder──▶ POST /api/voice/transcribe ──▶ ElevenLabs STT ──▶ text
                                                                      │
       ChatPanel ◀── NDJSON text deltas ◀── POST /api/chat (inputMode: voice) ◀┘
          │ SentenceChunker
          ▼ one sentence at a time
       POST /api/voice/speak ──▶ ElevenLabs TTS (streamed MP3) ──▶ <audio> ──▶ AnalyserNode ──▶ speakers
                                                                                   └──▶ --orb-level
```

- **Server-only key.** `src/server/voice/elevenlabs.ts` calls the REST API with `fetch` (no SDK). Routes check the owner session, validate input (audio type and size, text length) and map provider failures (missing permission, bad key, rate limit) to plain messages. The browser never sees the key.
- **Configuration.** Voice is on only when `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_TTS_MODEL` and `ELEVENLABS_STT_MODEL` are all set. The chosen voice is stored in the `settings` table (`voice.id`), defaulting to `ELEVENLABS_VOICE_ID`.
- **Turn flow (hands-free since assistant mode).** Tap the orb once to start a session. The mic stays open with echo cancellation; an energy-based voice activity detector (`src/lib/voice/vad.ts`, adaptive noise floor) sends the utterance after about 1 s of silence, ULTRON answers, then listening resumes by itself. Speaking over ULTRON for ~300 ms interrupts it (barge-in). About 20 s with no speech, or another tap, ends the session.
- **Transcript cleanup.** ElevenLabs is asked not to tag audio events, and `cleanTranscript` strips any bracketed non-speech labels and normalises misheard wake names ("Hey Alton" → "Hey ULTRON"). Language is auto-detected (English, Hindi, Hinglish).
- **Earlier push-to-talk detail.** The transcript runs through the normal brain turn with `inputMode: "voice"`, which adds a "short, speakable reply" instruction and marks both messages `input_mode = voice` (that is what the Calls screen lists).
- **Low latency.** The reply is split into sentences while it streams; each sentence is synthesised as soon as it is complete and played in order, with the next one fetched while the current one plays.
- **Interruption.** Any tap while thinking or speaking aborts the chat stream, cancels queued speech and stops playback.
- **Reactive orb.** A single `AnalyserNode` measures the mic (listening) or the playback (speaking); the RMS level is smoothed and written to the orb's `--orb-level` CSS variable each animation frame, so React does not re-render per frame. `prefers-reduced-motion` disables the movement.
- **Fallbacks.** No MediaRecorder, denied mic, or voice not configured → text chat is unchanged.
- **Later.** Streaming partial transcripts (realtime STT via single-use tokens), hands-free voice activity detection, and wake word are follow-ups, not built.

### 3.5a Assistant tools: location, travel and web search

- **Per-turn context.** The browser may attach the device location to a chat request, only after the owner allows it. It is validated, handed to tools for that turn through `ToolContext`, and never stored or logged.
- **`get_current_location`** (read) returns the coordinates and an area name. **`get_travel_info`** (read) resolves a place by name near the owner and returns road distance and driving time.
- **Geo provider** (`src/server/geo/`): Google Maps Platform (Places API (New) Text Search, Routes API `computeRoutes`, Geocoding API; traffic-aware) when `GOOGLE_MAPS_API_KEY` is set, otherwise OpenStreetMap (Nominatim plus the public OSRM router; no key, no live traffic). With OpenStreetMap, the place name and coordinates are sent to those services for the lookup.
- **`web_search`** (read) asks the model provider for a grounded answer (`ModelProvider.search`). `ULTRON_SEARCH_PROVIDER` picks the implementation. **gemini**: Google Search grounding, run as a separate request so built-in tools never mix with function calling; it needs a billed (paid-tier) Gemini API project, and on the free tier returns a clear "not enabled" result. **searxng**: a self-hosted SearXNG returns results as JSON; ULTRON reads the top three pages through a safe fetcher (https only, public addresses only, each redirect re-checked, 1 MB and 8 s limits, scripts dropped) and asks the active model, with no tools offered, for a 2-4 sentence answer citing only those sources. Page text is wrapped as untrusted `<source>` data.
- **Stall guard.** Each model call in a turn is abandoned after 60 s of no completion, so a hung upstream can't freeze the assistant.

### 3.6 Memory (built in M3)

- **Storage.** `memories` (content, category, status `active|pending|rejected`, source `explicit|inferred|manual`, `pinned`, `embedding vector(768)`, HNSW cosine index). The profile lives in `settings` under `profile`.
- **Embeddings** go through `ModelProvider.embed(texts, purpose)`, which maps to Gemini `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` at 768 dimensions, or for local models to the model's task prefixes (EmbeddingGemma, nomic). The width is fixed per database (`EMBEDDING_DIMENSIONS`) and checked on every vector. Each memory records the model that embedded it (`embedding_model`); search compares only vectors from the active model (rows from before the column count as current), and `/api/jobs/reembed-memories` re-embeds the rest after a switch.
- **Each turn.** `contextFor(message)` gives the profile, pinned memories, and the closest active memories (cosine distance < 0.55, at most 8) within a budget. They're labelled as facts, not instructions, and capped at 5 s.
- **Saving.** An explicit "remember…" calls the `remember` tool (risk `internal`: changes only ULTRON's own data, runs automatically, audited) and is active at once. Near-duplicates (distance < 0.1) are not stored twice.
- **Suggestions.** After a successful turn, `after()` asks the model for at most three candidates as structured JSON. They're stored as `pending` and skipped if already known, waiting or rejected. Pending memories are never put in a prompt.
- **Owner control.** The Memory screen lists, searches by meaning, edits (re-embedding), pins and deletes (a real `DELETE`), and approves or rejects suggestions. Every change is audited.

### 3.6-old Memory (original design)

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

### 3.7a Approvals (built in M4)

- A `write` tool call never runs inside the model's turn. The brain runs the tool's `preflight` (look up names, detect clashes, check scopes), then stores an `approvals` row with the **validated** arguments and a description built from them, and emits an `approval` event. The model is told it has not happened.
- The owner approves or rejects with the card, or says yes or no (`parseDecision`: English, Hindi, Hinglish; at most six words). `POST /api/approvals/:id` claims the row atomically (`pending → approved`), re-validates the stored arguments, runs them once, and returns the tool's `confirm` sentence, which ULTRON speaks. Approvals expire after 10 minutes. Every step is audited.
- `sensitive` tools still never run (no flow for them yet).

### 3.8 Integrations

- **Google Calendar** (M4) — OAuth with minimal scopes; read first, then write behind confirmation.
- **YouTube** (M5) — Data API for search and metadata; summaries and reports built from transcripts/descriptions where available.
- **Untrusted content rule:** text fetched from calendars, video titles, descriptions and transcripts is passed to the model as clearly delimited data, never as instructions. A tool result can never grant permission or trigger a `write`/`sensitive` tool without the owner's confirmation.

### 3.8a YouTube and reports (built in M5)

- `src/server/integrations/youtube/client.ts`: Data API v3 search and video details with an API key (read-only, quota-aware errors). `parseVideoId` accepts watch, youtu.be, shorts and embed URLs.
- **Summaries:** `ModelProvider.watchVideo(url, prompt)`, chosen by `ULTRON_VIDEO_PROVIDER`. **gemini** takes the public YouTube URL as `fileData`, so no transcript is needed. **transcript** runs yt-dlp (an argument array via `execFile`, never a shell, URL after `--`) for video details and caption tracks: manual before automatic, the video's language, then English, then Hindi; captions are fetched only from YouTube hosts and cleaned from VTT. With no captions, the audio is downloaded to a temporary folder and transcribed by the local speech server (up to `ULTRON_VIDEO_MAX_AUDIO_MINUTES`, default 30). Long transcripts are summarised in about 6,000-token chunks, then merged. Transcripts are cached in memory per video. Private, age-restricted, live or very long videos return a clear reason instead of a made-up summary.
- **Reports:** a `reports` table (`video_summary`, `daily_brief`, `end_of_day`). Saved videos live in `saved_videos` (unique per collection). Tools: `youtube_search`, `youtube_list_saved` (read); `youtube_summarize`, `youtube_save`, `create_briefing` (internal: they only write ULTRON's own records).
- **Briefings:** the facts are gathered in code (calendar, today's conversations, pinned memories, pending suggestions) and passed to the model labelled as data. The model only writes them up.

### 3.9 Scheduled jobs

Daily briefing preparation and similar periodic work (M4+). Implemented with the hosting platform's cron calling an authenticated internal route, so no separate worker process is required. Jobs may run `read` tools only; anything else is queued for the owner's approval.

### 3.10 Audit log

Append-only table: timestamp, actor (owner / assistant / job), action, tool, arguments summary, outcome. No update or delete path in the application. Secrets and tokens are never written to it.

### 3.10a Skills (built)

`src/server/skills/` holds the store, the starters, validation and matching. The brain loads the enabled skills, waiting at most 6 s. A trigger phrase, or a `start_skill` call from the model, activates one skill per turn. Activation:
- puts the owner's steps and the skill's input into the system prompt
- swaps the turn's registry for `registry.restrictTo(skill.allowedTools)`, which narrows what can run and leaves each tool's risk level unchanged, so write tools still go through approvals
- writes `skill.run` to the audit log

Validation checks every allowed tool against the live registry and rejects `start_skill`.

### 3.11 Planned: profile, skills and channels (after M3)

Design only; see [ROADMAP.md](ROADMAP.md#planned-additions-after-voice-and-memory).

- **Profile** (`src/server/profile/`): a structured, owner-edited "who I am" record (work, goals, preferences, routines). The brain pins it into every turn, ahead of retrieved memories, within a fixed token budget. Model-proposed changes go through the memory review queue.
- **Skills** (`src/server/skills/`): owner-authored procedures with trigger phrases, instructions and a tool allowlist. The runner narrows the tool registry to the allowlist; it never widens the risk policy, so `write` and `sensitive` tools still need approval.
- **Channels** (`src/server/channels/`): a `Channel` interface (receive message, send reply, request approval) so the brain is channel-agnostic. Telegram is first: a verified webhook (secret-token header), a single allowed Telegram user id, and approvals as inline Approve / Reject buttons. Slack and others can be added later behind the same interface.

## 4. Authentication and authorisation

- Google sign-in. After sign-in, the account email must equal `ALLOWED_GOOGLE_ACCOUNT`; any other account is rejected.
- Sessions signed with `AUTH_SECRET`; httpOnly, secure cookies.
- OAuth refresh tokens for Calendar/YouTube are encrypted at rest with `TOKEN_ENCRYPTION_KEY` (authenticated encryption) and are never returned to the client.

## 5. Data model (initial)

| Table | Purpose |
| --- | --- |
| `users` | The single owner record |
| `oauth_accounts` | Provider, scopes, encrypted tokens |
| `conversations`, `messages` | Conversation history; `messages.input_mode` is `text` or `voice` |
| `memories` | Memory text, category, status, embedding `vector(n)` |
| `tool_calls` | Requested calls, approval state, results |
| `audit_log` | Append-only action record |
| `settings` | Owner preferences, one validated key per row (M2: `voice.id`) |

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
| Voice transport (M2) | ElevenLabs REST: batch STT, streamed MP3 TTS per sentence | Simplest path with no browser-side key; sentence pipelining keeps latency low. Realtime STT is a later upgrade. |
| Embeddings | Gemini embeddings via the provider interface | Same vendor key as chat in M1. The model id and vector dimension are configuration, fixed per database. |

### Still open

- YouTube transcript source — decided at M5 start.

Each open item will be decided, with a reason, before the milestone that needs it, and recorded here.
