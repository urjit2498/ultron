# ULTRON Roadmap

> **Command center:** Home is now a real-data dashboard with the WebGL particle orb (see ARCHITECTURE §3.1a).
>
> **Status:** M1 (PR #1) and M2 Voice (PR #2) merged. Assistant mode built. M3–M6 and the planned additions (profile, skills, Telegram) are not started. Each milestone begins only after the owner approves it.

Milestones are ordered so that every one ships something usable and builds on the previous one. Module paths refer to the layout in [ARCHITECTURE.md](ARCHITECTURE.md#3-modules).

---

## M1 — Foundation

**Goal:** a signed-in, responsive app where the owner can chat with ULTRON by text, with streaming replies, settings, an audit log and the tool-registry skeleton in place.

**Files and modules**
- `package.json`, `tsconfig.json`, `next.config.*`, Tailwind config, ESLint/Prettier config
- `src/app/` — layout, Assistant page, Settings page, `/api/chat`, auth routes
- `src/components/` — app shell, orb (all six states), chat view, message input
- `src/server/config/`, `auth/`, `db/`, `brain/`, `providers/` (interface + Gemini adapter), `tools/` (registry, risk levels, confirmation gate), `audit/`
- `public/manifest.webmanifest`, service worker
- `.github/workflows/ci.yml`

**Dependencies (justified at install time)**
Next.js, React, TypeScript, Tailwind CSS; Google Gen AI SDK; Auth.js; Neon serverless Postgres driver + Drizzle ORM/drizzle-kit; Zod for validation; Vitest + Testing Library; Playwright for end-to-end tests. Hosting: Vercel.

**Implementation requirements**
- Google sign-in; only `ALLOWED_GOOGLE_ACCOUNT` can sign in. All API routes reject unauthenticated or non-allowlisted requests.
- Env config validated at start-up; clear error listing missing variables.
- `ModelProvider` interface with `generate`, `stream`, `embed`; Gemini adapter; active provider and model id from settings/config.
- Streaming chat persisted to `conversations`/`messages`.
- Tool registry with risk levels and confirmation gate, plus one harmless `read` tool (e.g. current date/time) to prove the loop end to end.
- Append-only audit log for sign-in, chat turns and tool calls.
- Responsive shell 360 px → desktop; PWA installable.
- CI: install, type-check, lint, unit tests, build.

**Testing requirements**
- Unit: config validation, allowlist check, provider adapter mapping (with a fake SDK), tool registry risk policy, audit writer.
- Integration: `/api/chat` streams with a fake provider; unauthenticated request → 401; non-allowlisted account → rejected.
- E2E (Playwright): sign-in stub → send message → streamed reply appears; mobile and desktop viewports.
- Lint rule: client code cannot import `src/server/**`.

**Acceptance criteria**
- A non-allowlisted Google account cannot reach any page or API.
- A text message gets a streamed reply from Gemini; switching provider config needs no code change outside `providers/`.
- No secret appears in the client bundle (checked in CI by scanning the build output for key names/values).
- Orb renders all six states; layout has no horizontal scroll at 360 px.
- CI is green on the default branch.

---

## M2 — Voice

**Status: built** on branch `claude/m2-voice` (stacked on M1). Verified against the real ElevenLabs and Gemini APIs through the app's routes (speech, transcription, voice list, spoken-mode chat turn). Not yet tried with a live microphone on real devices.

**Goal:** push-to-talk voice conversation with spoken replies, and an orb that visibly reacts to sound.

**Files and modules:** `src/server/voice/` (ElevenLabs client, limits), `src/server/settings/` (chosen voice), `src/app/api/voice/{transcribe,speak,voices}`, `src/components/voice/voice-engine.ts`, `src/lib/voice/` (sentence chunking, audio level), `ChatPanel`, `Orb`, Settings voice picker, Calls page; migration `0002_voice` (`messages.input_mode`, `settings`).

**Dependencies:** ElevenLabs REST API over `fetch` (no SDK); browser MediaRecorder and Web Audio. No new npm packages.

**Implemented**
- Tap the orb (or mic button) to talk, tap again to send; recordings stop themselves at 60 s.
- The server transcribes (`ELEVENLABS_STT_MODEL`) and runs the normal brain turn with a "spoken reply" prompt; the client speaks the reply sentence by sentence (`ELEVENLABS_TTS_MODEL`) while it streams, so speech starts before the reply finishes.
- Orb states follow the voice loop: `listening → thinking → speaking → idle`, and `error` with a readable message. While listening the orb ripples with the mic level; while speaking it pulses with the voice's output amplitude (Web Audio `AnalyserNode` written to a CSS variable, no per-frame React renders). Reduced motion turns the movement off.
- Interrupt: tapping the orb, the mic or Stop while ULTRON is thinking or speaking stops audio, queued speech and the model reply.
- Transcript: your recognised words appear as a "Voice" message and ULTRON's reply streams on screen as it is spoken.
- Settings → Voice lists the voices the key can see and saves the choice (default `ELEVENLABS_VOICE_ID`, George). Without the Voices permission it shows the voice in use and why the list is empty.
- Calls lists conversations with spoken turns (start time, length, number of spoken turns) and opens them on Home.
- Fallbacks: no mic support, denied mic, or voice not configured → text chat works unchanged. ElevenLabs permission, auth and rate-limit errors are explained in plain words. The key is only used server-side.

**Not yet (follow-ups)**
- Partial transcription while you speak (ElevenLabs realtime STT with single-use tokens). Today your words appear after you tap send.
- Hands-free mode (voice activity detection / wake word).
- Measured first-audio latency and the device matrix (desktop Chrome, Safari iOS, Chrome Android).
- Carried from M1: Playwright end-to-end tests and an offline service worker (now in M6).

**Testing**
- Unit: ElevenLabs client against a fake `fetch` (URLs, model ids, key header, error reasons without leaking the key); audio upload limits; sentence chunking and markdown stripping; audio level maths; voice config gating; orb reactive states; brain records `input_mode` and uses the spoken prompt.
- Manual, pending a key with the right permissions: spoken question → spoken answer; interrupt mid-reply; deny mic → text still works.

**Acceptance criteria**
- Spoken question → spoken answer, with first-audio latency measured and recorded.
- Denying the mic leaves text chat fully working.
- No ElevenLabs key reaches the browser (CI scans the client bundle).
- The orb visibly tracks the mic level while listening and the voice amplitude while speaking, and stays still with reduced motion.

---

## Assistant mode (between M2 and M3)

**Status: built** on `claude/assistant-mode`.

- Voice-first Home: full-screen orb, live caption of what you said and ULTRON's answer (fades after a few seconds), transcript in a History drawer, keyboard as a fallback.
- Hands-free sessions with silence detection (~1 s), automatic re-listening, barge-in, a 20 s idle timeout, and echo cancellation.
- Cleaner speech-to-text: no audio-event tags, bracketed labels stripped, "ULTRON" mishearings normalised, language auto-detected.
- Tools: `get_current_location`, `get_travel_info` (Google Maps when `GOOGLE_MAPS_API_KEY` is set, OpenStreetMap otherwise) and `web_search` (Gemini Google Search grounding; needs a billed Gemini project).
- An assistant-style system prompt: uses tools instead of refusing, gives short spoken answers, and says what would enable a missing capability.

---

## M3 — Memory

**Status: built** on `claude/m3-memory`, tested live against Neon and Gemini.

Built: `memories` table with 768-dimension Gemini embeddings and an HNSW cosine index; `remember` (an internal-risk tool: active at once, audited, de-duplicated) and `recall_memories` (read); suggested memories extracted after each turn (via `after()`), always `pending` until the owner keeps them; per-turn context made of the "Who I am" profile, pinned memories, then up to 8 relevant memories within a 3,000-character budget; a Memory screen with profile editor, review queue, search by meaning, edit (re-embeds), pin and delete. "Who I am" (M3.1) is folded in as the profile section. Turns never wait more than 5 s on memory.

**Goal:** ULTRON remembers what matters and the owner stays in control of it.

**Files and modules:** `src/server/memory/`, `memories` table + `pgvector` migration, Memory page, brain prompt assembly.

**Dependencies:** `pgvector` extension; embedding via the provider interface.

**Implementation requirements**
- Explicit "remember…" saves immediately; inferred memories enter the review queue as `pending`.
- Seven categories as defined in the architecture.
- Retrieval by similarity + category/recency within a token budget.
- Memory page: approve/reject queue, list, search, edit, delete.
- "What do you know about me?" answers from stored memories.

**Testing requirements:** unit tests for retrieval ranking and budget; integration test that pending memories are never injected into prompts; E2E for approve → used in next reply, delete → no longer used.

**Acceptance criteria**
- An explicit save is used in the next conversation.
- An inferred memory is not used until approved.
- Deleting a memory removes it from storage and from future prompts.

---

## Planned additions after voice and memory

Requested from the owner's reference video and approved on 2026-12-07. **Planned, not built.** They come after M2 Voice and M3 Memory, and each goes through the same brain, tool policy, approvals and audit log.

### M3.1 — "Who I am" profile

**Goal:** ULTRON always knows the essentials about the owner without being reminded.

**Files and modules:** `src/server/profile/` (schema, store, prompt section), `profile` table, Settings → Profile editor, brain prompt assembly.

**Dependencies:** M3 memory (the profile is the pinned layer above retrieved memories).

**Implementation requirements**
- Structured sections: work (role, company, current projects), goals, preferences (tone, units, language), routines (working hours, time zone, recurring commitments).
- Editable in Settings. Each field is validated and length-capped so the prompt stays within a fixed token budget.
- Pinned into every turn's context (text, voice and other channels), ahead of retrieved memories, and labelled as owner-provided facts.
- ULTRON may *propose* profile updates from conversation. They land in the M3 review queue and change nothing until approved.

**Testing requirements:** unit tests for validation and the token budget; a brain test that the profile is present in every turn and that proposed updates are never applied without approval; an E2E test that an edit is reflected in the next reply.

**Acceptance criteria:** after editing the profile, a new conversation answers "what am I working on?" correctly; an inferred update never changes the profile without approval.

### M3.2 — Skills

**Status: built** on `claude/skills`, tested live.

Built:
- a `skills` table, plus four starter skills seeded once: Morning briefing, Prepare for my next meeting, Summarise this video, Wrap up my day
- triggering by phrase (whole words, longest match, with lead-ins like "Hey ULTRON" ignored), with the text after the phrase passed as the skill's input
- the model can also choose a skill with `start_skill`
- a running skill gets a narrowed registry (`restrictTo`) holding only its allowed tools; write tools still need approval, and `start_skill` can never be allowed
- a Skills screen to create, edit, turn on or off, delete and run (Run fills in the trigger phrase on Home; the owner still taps Ask)
- a Skills panel on the dashboard, and `skill.run` entries in the audit log
- an optional fallback chat model (`ULTRON_CHAT_FALLBACK_MODEL`), tried once when Gemini reports "high demand"

**Goal:** reusable, named procedures ("morning briefing", "prepare for a meeting") that ULTRON runs on request.

**Files and modules:** `src/server/skills/` (schema, store, runner), `skills` table, Skills screen (list, create, edit, enable/disable), brain integration.

**Dependencies:** tool registry and approval flow (M1, M4); profile and memory for context.

**Implementation requirements**
- Each skill has a name, trigger phrases, step-by-step instructions, and an explicit allowlist of tools it may use.
- A skill can only call tools on its allowlist, and only within the normal risk policy: `read` runs, `write` and `sensitive` still need the owner's approval, blocked tools stay blocked. A skill can never raise its own permissions.
- Triggered by phrase match or chosen by the model; the owner sees which skill is running.
- Skill instructions are owner-authored configuration. Content fetched while a skill runs is still treated as data, never instructions.
- Every skill run and its tool calls are audited with the skill name.

**Testing requirements:** runner tests proving that tools outside the allowlist are refused, write tools still require approval, and blocked tools never run; trigger-matching tests; validation tests for create and edit.

**Acceptance criteria:** a "morning briefing" skill runs from a voice or text request using only its allowed tools; editing a skill changes its next run; a skill attempting a tool it isn't allowed is refused and audited.

### M3.3 — Telegram channel

**Goal:** talk to ULTRON from a phone through a private Telegram bot.

**Files and modules:** `src/server/channels/` (a `Channel` interface plus a `telegram/` adapter), `/api/channels/telegram/webhook`, channel status in Settings, approvals over Telegram.

**Dependencies:** Telegram Bot API; new server-only env vars `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ALLOWED_USER_ID`.

**Implementation requirements**
- The webhook verifies Telegram's secret-token header on every request; anything without it is rejected before processing.
- Only `TELEGRAM_ALLOWED_USER_ID` is served. Other users get no reply, and the attempt is audited.
- Same brain, memory, profile, skills and tool policy as the app. Telegram conversations are stored with a `telegram` channel marker.
- Approvals: a `write` action requested over Telegram comes back as a confirmation message with Approve / Reject buttons stating exactly what will happen, and it expires like any approval.
- The `Channel` interface (receive, send, request approval) lets Slack or others be added later without changing the brain.
- Voice notes are deferred (they would reuse M2 transcription).

**Testing requirements:** webhook verification (missing or wrong secret → rejected); allowlist enforcement; approval round-trip through callback buttons; brain integration with a fake Telegram client.

**Acceptance criteria:** the owner can chat with ULTRON from Telegram with the same context as the app; another Telegram account gets nothing; a write action over Telegram runs only after tapping Approve.

---

## M4 — Calendar and Today

**Status: built** on `claude/m4-calendar`. Unit-tested end to end with fakes, and the unconnected path was tested live. A live Google connection still needs `http://localhost:3000/api/connect/google/callback` added to the OAuth client.

Built: incremental Google OAuth separate from sign-in (`calendar.readonly` first, `calendar.events` only after "Allow changes"), with a CSRF state cookie and tokens encrypted with `TOKEN_ENCRYPTION_KEY`; refresh that handles revocation (an `invalid_grant` marks the connection, and the app shows Reconnect); the calendar's own time zone (Asia/Kolkata fallback) via pure, tested time helpers; tools `calendar_list_events`, `calendar_find_free_time` (read), and `calendar_create_event`, `calendar_move_event` (write, with preflight clash and permission checks); the first approval flow (an `approvals` table, an approval card on Home, spoken yes/no in English, Hindi and Hinglish, single-use, 10-minute expiry, exactly the stored arguments run); a Meetings screen (connect, reconnect, allow changes, disconnect, the next 7 days); and a Today strip on Home. Invite text is passed to the model as untrusted data.

**Goal:** ULTRON knows the owner's schedule and can manage it with approval.

**Files and modules:** `src/server/integrations/google-calendar/`, calendar tools, `src/server/jobs/`, Today page, OAuth token storage.

**Dependencies:** Google Calendar API; hosting cron.

**Implementation requirements**
- Connect Calendar with minimal scopes; tokens encrypted with `TOKEN_ENCRYPTION_KEY`.
- `read` tools: list events, find free time. `write` tools: create/move event — confirmation shows title, time, attendees exactly.
- Deleting events and inviting attendees are `sensitive`.
- Today page: agenda and a daily briefing prepared by a scheduled job.
- Event text is treated as data (prompt-injection guard).

**Testing requirements:** adapter tests with recorded API fixtures; confirmation-gate tests (write never runs without approval); injection test: an event description containing instructions does not trigger a tool.

**Acceptance criteria**
- "What's on tomorrow?" is answered correctly.
- "Book 30 minutes with X on Friday" shows a precise confirmation and only then creates the event.
- Tokens in the database are ciphertext.

---

## M5 — YouTube and Reports

**Status: built** on `claude/m5-youtube-reports`. Video summaries, briefings and the job endpoint were tested live. YouTube search needs `YOUTUBE_API_KEY`.

Built: video summaries by having Gemini watch the public YouTube URL directly (no transcript needed; tested live); YouTube Data API search for videos and channels plus video details (`YOUTUBE_API_KEY`); saved collections (`saved_videos`); a `reports` table with a Reports screen, report pages, Read aloud (ElevenLabs, sentence by sentence) and delete; a morning brief and end-of-day report built only from real data (calendar, today's conversations, pinned memories, pending suggestions), available on request (`create_briefing`, buttons) and on a schedule (Vercel Cron → `/api/jobs/:job`, protected by `CRON_SECRET`, 07:00 and 21:00 IST). Jobs only read data and write ULTRON's own reports. Uploader text, video content and invite titles are treated as data.

**Goal:** search and summarise YouTube content and produce reports.

**Files and modules:** `src/server/integrations/youtube/`, YouTube tools, report generation in the brain, Reports view.

**Dependencies:** YouTube Data API (`YOUTUBE_API_KEY`); transcript source decided at M5 start (official captions API needs OAuth; availability varies).

**Implementation requirements**
- `read` tools: search videos, get metadata, get transcript where available.
- Summaries and structured reports saved and viewable later.
- Video titles, descriptions and transcripts treated as untrusted data.
- Quota-aware: cache results, surface quota errors clearly.

**Testing requirements:** adapter tests with fixtures; quota-exceeded handling; injection test with a malicious description.

**Acceptance criteria**
- "Summarise this video" with a link returns a summary, or a clear reason it can't (no transcript).
- Reports persist and can be reopened.

---

## M6 — Production hardening

**Status: built** on `claude/m6-hardening` (everything that doesn't need a deployment).

Built:
- **Route guard:** owner check, same-origin check on writes, and per-route rate limits on every API route. A test fails CI if a new route skips it.
- **Daily spend caps:** for Gemini requests, spoken characters and transcriptions, configurable, with usage bars in Settings.
- **Errors and logs:** error screens; an `onRequestError` monitoring hook that writes redacted JSON logs, with keys, tokens and connection strings stripped.
- **Security headers:** a strict CSP, HSTS in production, and a fixed Permissions-Policy. Before this, it blocked geolocation entirely.
- **Open redirect fixed:** the Calendar connect route accepted `?return=//evil`; it no longer does.
- **Offline shell:** a service worker that caches only the public offline page and icons.
- **Accessibility:** a skip link and a `main` landmark; red text now uses `#ff6274`, because `#e5243b` fails WCAG AA on black.
- **Tests and budgets:** Playwright journeys with mocked APIs on desktop and phone, axe checks on every screen, and a JS performance budget in CI.

Still needs a deployment: backups and a restore drill on Neon, an error-tracking destination for the logs, and Lighthouse on the live URL.

**Goal:** reliable, observable, secure daily use.

**Scope**
- Rate limiting and cost guards on model and voice calls; monthly spend visibility.
- Error tracking and structured logs without personal data or secrets.
- Backups and a tested restore for Postgres.
- Security review: headers/CSP, dependency audit, secret scanning in CI, OAuth scope review.
- Accessibility pass (keyboard, screen reader labels, reduced motion for the orb).
- Performance budget for first load on mobile.
- Data export and full account deletion.
- Playwright end-to-end tests across desktop and mobile viewports, and a service worker that caches the app shell (never personal data) — carried from M1.

**Acceptance criteria**
- Restore from backup tested and documented.
- CI blocks on secret detection and high-severity vulnerabilities.
- Lighthouse/axe checks meet agreed thresholds on mobile.

## Local providers — free, open-source stack

Every paid service can be swapped for a free, local one, per capability, by configuration. Setup: [docs/LOCAL.md](docs/LOCAL.md).

Built:

- Brain and embeddings on any OpenAI-compatible server (`ULTRON_MODEL_PROVIDER=openai-compatible`, Ollama by default): streamed text and tool calls, JSON output with one retry, `<think>` text never shown or spoken, inline `<tool_call>` blocks parsed, a fallback model, readable errors when the server is down or a model is missing.
- Memory records which model made each vector; search never compares vectors across models; `/api/jobs/reembed-memories` re-embeds after a switch.
- Voice on Speaches (`ULTRON_VOICE_PROVIDER=openai-compatible`): Whisper transcription, Kokoro speech (George, `bm_george`), voice list in Settings. No key needed.
- Web search on self-hosted SearXNG with a safe page fetcher and source-cited answers from the local model.
- Video summaries from yt-dlp captions, with local Whisper for videos without captions; keyless YouTube search through yt-dlp.
- Local Postgres + pgvector (standard driver, picked by `DATABASE_URL`), `docker-compose.local.yml`, CI migration check on plain Postgres.

Not built yet: an in-app scheduler for reports off Vercel (use cron, see docs/LOCAL.md), a Settings screen to switch providers and run live health checks, picking a Hindi voice automatically for Hindi replies, a stored transcript cache and background jobs for long uncaptioned videos, and meeting summaries.
